"""Normalize the browser's observed records without inventing platform IDs or rosters."""
from __future__ import annotations

import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

FORMAT = "xiaomawang-cpp-homework-batch"
SOURCE = "edge-homework-batch"
try:
    TIMEZONE = ZoneInfo("Asia/Shanghai")
except ZoneInfoNotFoundError:
    # Windows Python without a timezone package still supports current China Standard Time.
    TIMEZONE = timezone(timedelta(hours=8))
RESULTS = {"correct": "通过", "incorrect": "未通过", "unknown": "待核对"}


def _day(timestamp: int) -> str:
    return datetime.fromtimestamp(timestamp, TIMEZONE).date().isoformat()


def _attempts(detail: dict[str, Any], label: str) -> dict[int, str]:
    result: dict[int, str] = {}
    for group in detail.get("attempts", []):
        if group.get("label") != label:
            continue
        for item in group.get("items", []):
            number = item.get("number")
            status = item.get("status")
            if type(number) is int and number > 0:
                result[number] = status if number not in result and status in RESULTS else "unknown"
    return result


def _sources(detail: dict[str, Any], number: int) -> list[dict[str, Any]]:
    return [
        block for block in detail.get("sourceCodeBlocks", [])
        if block.get("questionNumber") == number
        and block.get("sourceKind") == "student"
        and str(block.get("text") or "").strip()
    ]


def normalize_batch(batch: dict[str, Any]) -> dict[str, Any]:
    if batch.get("format") != FORMAT or batch.get("version") != 1:
        raise ValueError("不是受支持的 Edge C++ 作业批次 JSON")
    scope = batch.get("scope") or {}
    start, end = _day(scope["startTime"]), _day(scope["endTime"])
    if start > end:
        raise ValueError("批次日期范围无效")
    records = batch.get("records")
    if not isinstance(records, list):
        raise ValueError("批次没有有效的作业记录列表")
    observed = set()
    sessions: dict[tuple[str, str, str], dict[str, Any]] = {}
    issues = []
    for record in records:
        detail = record.get("detail")
        if not detail:
            issues.append({key: record.get(key) for key in ("index", "homeworkId", "status", "reason")})
            continue
        homework_id = str(record.get("homeworkId") or "")
        if not homework_id.isdecimal() or homework_id in observed:
            raise ValueError("作业详情缺少平台作业 ID 或重复出现")
        observed.add(homework_id)
        metadata = detail.get("metadata") or {}
        name, class_code, lesson_time = (
            str(metadata.get(key) or "").strip() for key in ("studentName", "className", "lessonTime")
        )
        lesson = str(metadata.get("lessonName") or "").strip() or "课次名称待核对"
        if not (name and class_code and lesson_time):
            issues.append({"index": record.get("index"), "homeworkId": homework_id, "status": "partial", "reason": "学生、班级或课次身份不完整"})
            continue
        try:
            lesson_date = date.fromisoformat(lesson_time[:10]).isoformat()
        except ValueError:
            issues.append({"index": record.get("index"), "homeworkId": homework_id, "status": "partial", "reason": "上课日期格式无法核对"})
            continue
        if not start <= lesson_date <= end:
            issues.append({"index": record.get("index"), "homeworkId": homework_id, "status": "partial", "reason": "上课日期超出本批范围"})
            continue
        first = _attempts(detail, "首次答题结果")
        latest = _attempts(detail, "最新答题结果")
        cards: dict[int, dict[str, Any]] = {}
        ambiguous = set()
        for card in detail.get("questions", []):
            number = card.get("number")
            if card.get("numberVerified") is True and type(number) is int and number > 0:
                if number in cards:
                    ambiguous.add(number)
                cards[number] = card
        questions = []
        for number in sorted(set(first) | set(latest) | set(cards)):
            card = cards.get(number, {}) if number not in ambiguous else {}
            latest_result = latest.get(number, "unknown")
            type_name = card.get("type", "待核对")
            submission_count = card.get("submissionCount")
            sources = _sources(detail, number) if latest_result == "incorrect" and type_name in {"编程题", "创作题"} and submission_count != 0 else []
            questions.append({
                "number": number,
                "title": card.get("title") or f"第 {number} 题",
                "type": type_name,
                "requirement": card.get("requirement", "未标注"),
                "numberVerified": bool(card),
                "firstResult": first.get(number, "unknown"),
                "latestResult": latest_result,
                "submissionCount": submission_count,
                "correctSubmissionCount": card.get("correctSubmissionCount"),
                "historicalCorrectRate": card.get("historicalCorrectRate"),
                "contentMarkdown": card.get("contentMarkdown"),
                "studentSource": sources,
            })
        session_key = (class_code, lesson_time, lesson)
        session = sessions.setdefault(session_key, {
            "classCode": class_code, "lessonName": lesson, "lessonDate": lesson_date,
            "lessonTime": lesson_time, "rosterStatus": "not_collected", "students": [],
        })
        if record.get("status") != "success":
            issues.append({key: record.get(key) for key in ("index", "homeworkId", "status", "reason")})
        session["students"].append({
            "homeworkId": homework_id,
            "studentId": record.get("studentId"),
            "studentName": name,
            "submittedAt": metadata.get("submittedAt") or None,
            "capturedAt": record.get("capturedAt"),
            "source": record.get("source"),
            "pageSummary": detail.get("summary", {}),
            "questions": questions,
            "warnings": detail.get("warnings", []),
            "sourceOutcomes": record.get("sourceOutcomes", []),
        })
    return {
        "schemaVersion": 2, "source": SOURCE, "batchId": batch.get("batchId"),
        "startDate": start, "endDate": end, "exportedAt": batch.get("exportedAt"),
        "preparedAt": datetime.now(TIMEZONE).isoformat(timespec="seconds"),
        "scope": scope, "plannedCount": batch.get("planned"), "processedCount": len(records),
        "sessions": sorted(sessions.values(), key=lambda session: (session["classCode"], session["lessonTime"], session["lessonName"])),
        "issues": issues,
    }


def _escape_cell(value: Any) -> str:
    return str(value if value is not None else "").replace("|", r"\|").replace("\n", " ")


def _suggestion(question: dict[str, Any], lesson: str) -> str:
    topic = f"{lesson} {question['title']} {str(question.get('contentMarkdown') or '')[:400]}"
    if "数组" in topic:
        return "先写出合法下标范围，再用只有 1 个元素、含重复元素和最后一个元素决定答案的输入检查。"
    if any(word in topic for word in ("循环", "累计", "累加", "求和")):
        return "手算前两轮，逐行对照循环初值、结束条件和累加变量的变化，再试最小输入。"
    if any(word in topic for word in ("分支", "条件", "判断")):
        return "先列出每种条件对应的输出，再用临界值和它两侧的输入各测试一次。"
    if "背包" in topic or "动态规划" in topic:
        return "先解释状态代表什么，再用一两件物品手算转移，核对初始化和循环方向。"
    return "先手算一个最小样例，把每一步的中间结果写下来，再与程序输出逐项对照。"


def _view(student: dict[str, Any], lesson: str) -> tuple[str, str, str, list[dict[str, Any]]]:
    questions = student["questions"]
    observed = [q for q in questions if q["latestResult"] != "unknown"]
    correct = [q for q in observed if q["latestResult"] == "correct"]
    incorrect = [q for q in observed if q["latestResult"] == "incorrect"]
    revised = [q for q in correct if q["firstResult"] == "incorrect"]
    total = student["pageSummary"].get("total")
    coverage = f"最新已核对 {len(observed)} 题，{len(correct)} 题通过"
    if total and str(total).isdecimal() and len(observed) != int(total):
        coverage += f"，页面显示共 {total} 题，其余题待核对"
    progress = "、".join(f"第 {q['number']} 题《{q['title']}》" for q in revised)
    progress = f"{progress}已从首次答错订正通过。" if progress else ""
    target = incorrect[0] if incorrect else questions[0] if questions else {"title": lesson}
    tip = _suggestion(target, lesson)
    todo = [q for q in incorrect if q["type"] in {"编程题", "创作题"} and q["submissionCount"] != 0
            and (q["submissionCount"] is not None or q["studentSource"] or any(
                item.get("questionNumber") == q["number"] and item.get("status") not in {"unknown", "unavailable"}
                for item in student["sourceOutcomes"]
            )) and not any(block.get("complete") is True for block in q["studentSource"])]
    return coverage, progress, tip, todo


def write_batch_reports(report: dict[str, Any], output: Path) -> dict[str, Path]:
    if report.get("schemaVersion") != 2 or report.get("source") != SOURCE:
        raise ValueError("不是受支持的浏览器标准化作业数据")
    output.mkdir(parents=True, exist_ok=True)
    paths = {"normalized": output / "normalized-week.json", "teacher": output / "班级作业完成情况.md",
             "parent": output / "家长反馈-微信版.md", "short": output / "作业批改短评-300字内.md"}
    date_range = f"{report['startDate']} 至 {report['endDate']}"
    scope = report["scope"]
    teacher = [f"# {date_range} C++ 班级作业完成情况", "",
               f"筛选列表共 {scope.get('siteTotal') if scope.get('siteTotal') is not None else '待核对'} 条。本轮处理 {report['processedCount']} / {report.get('plannedCount')} 条。",
               "本次数据源为筛选作业列表。班级名单和个人完整应做清单未采集，缺交人数、个人缺交题数留待核对。", ""]
    parent = [f"# {date_range} C++ 家长反馈草稿", "", "请教师核对覆盖范围与逐题状态后使用。", ""]
    short = [f"# {date_range} 作业批改短评", ""]
    missing = []
    parent_groups: dict[str, dict[tuple[str, Any], dict[str, Any]]] = {}
    for session in report["sessions"]:
        lesson, class_code = session["lessonName"], session["classCode"]
        teacher.extend([f"## {class_code} · {session['lessonDate']} · {lesson}", "",
                        "| 学生 | 作业记录 | 最新通过 | 最新未通过 | 首次到最新 |", "| --- | --- | --- | --- | --- |"])
        short.extend([f"## {class_code} · {lesson}", ""])
        for student in session["students"]:
            coverage, progress, tip, todo = _view(student, lesson)
            questions = student["questions"]
            wrong = [f"第 {q['number']} 题《{q['title']}》" for q in questions if q["latestResult"] == "incorrect"]
            message = f"{coverage}。{progress}"
            if wrong:
                message += f"待订正：{'、'.join(wrong)}。"
            message += f"下次练习建议：{tip}继续保持练习。"
            values = [student["studentName"], student["homeworkId"], coverage, "、".join(wrong) or "已核对题目中无", progress or "未显示错转对"]
            teacher.append("| " + " | ".join(map(_escape_cell, values)) + " |")
            key = ("student", student["studentId"]) if student.get("studentId") is not None else ("homework", student["homeworkId"])
            item = parent_groups.setdefault(class_code, {}).setdefault(key, {"name": student["studentName"], "lessons": []})
            item["lessons"].append((session["lessonDate"], lesson, message))
            short.append(f"- {student['studentName']}（作业 {student['homeworkId']}）：{message[:300]}")
            for question in todo:
                missing.extend([f"## {class_code} · {lesson} · {student['studentName']}（作业 {student['homeworkId']}）",
                                f"第 {question['number']} 题《{question['title']}》", "", "```cpp", "```", ""])
        teacher.append("")
        short.append("")
    for class_code, students in parent_groups.items():
        parent.extend([f"## {class_code}", ""])
        for person in sorted(students.values(), key=lambda value: value["name"]):
            name = person["name"]
            parent.extend([f"### {name}", "", f"{name}爸爸妈妈好，这是{name}同学本周的 C++ 作业情况 😊", ""])
            for date, lesson, message in sorted(person["lessons"]):
                parent.extend([f"{date}《{lesson}》", message, ""])
    if report["issues"]:
        teacher.extend(["## 需要核对的采集条目", ""])
        teacher.extend(f"- 第 {int(issue.get('index') or 0) + 1} 条，作业 {issue.get('homeworkId') or 'ID 未取得'}。{issue.get('reason') or issue.get('status')}" for issue in report["issues"])
    if not report["sessions"]:
        teacher.append("本批尚无可按学生和课次整理的详情。请先核对采集条目。")
        parent.append("本批尚无可生成的学生反馈。")
    paths["normalized"].write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for key, lines in (("teacher", teacher), ("parent", parent), ("short", short)):
        paths[key].write_text("\n".join(lines).rstrip() + "\n", encoding="utf-8")
    if missing:
        paths["supplement"] = output / "待补充.md"
        paths["supplement"].write_text("# 仍未通过且缺少完整学生源码的编程题\n\n" + "\n".join(missing), encoding="utf-8")
    return paths


def generate_batch(batch: dict[str, Any], output: Path) -> dict[str, Path]:
    report = normalize_batch(batch)
    output.mkdir(parents=True, exist_ok=True)
    raw = output / "原始作业批次.json"
    raw.write_text(json.dumps(batch, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    paths = write_batch_reports(report, output)
    return {"raw": raw, **paths}
