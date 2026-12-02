"""Edge Native Messaging entry point. Generates feedback for one local batch."""
from __future__ import annotations

import json
import struct
import sys
from pathlib import Path
from uuid import UUID

from .browser_batch import generate_batch

OUTPUT = Path(__file__).resolve().parent.parent / "runs"
MAX_BYTES = 64 * 1024 * 1024


def read_message(stream):
    header = stream.read(4)
    if len(header) != 4:
        raise ValueError("本机连接未收到完整消息头")
    size = struct.unpack("<I", header)[0]
    if not 0 < size <= MAX_BYTES:
        raise ValueError("单批数据超过本机处理上限，请分日期导出")
    body = stream.read(size)
    if len(body) != size:
        raise ValueError("本机连接收到不完整的数据")
    message = json.loads(body.decode("utf-8"))
    if not isinstance(message, dict):
        raise ValueError("本机连接消息格式无效")
    return message


def response(stream, message):
    raw = json.dumps(message, ensure_ascii=False).encode("utf-8")
    stream.write(struct.pack("<I", len(raw)))
    stream.write(raw)
    stream.flush()


def handle(message, output_root=OUTPUT):
    if message.get("action") == "ping":
        return {"ok": True, "version": 1}
    if message.get("action") != "generate" or not isinstance(message.get("batch"), dict):
        raise ValueError("本机连接仅支持生成作业反馈")
    batch = message["batch"]
    try:
        batch_id = UUID(str(batch.get("batchId")))
    except ValueError:
        raise ValueError("批次 ID 无效") from None
    output_root.mkdir(parents=True, exist_ok=True)
    for revision in range(1, 1000):
        output = output_root / f"浏览器批次-{batch_id}-{revision}"
        try:
            output.mkdir(exist_ok=False)
        except FileExistsError:
            continue
        generate_batch(batch, output)
        return {"ok": True, "directory": str(output.resolve())}
    raise ValueError("同一批次的报告版本过多，请另建批次")


if __name__ == "__main__":
    try:
        response(sys.stdout.buffer, handle(read_message(sys.stdin.buffer)))
    except (ValueError, KeyError, TypeError, OSError, OverflowError) as error:
        response(sys.stdout.buffer, {"ok": False, "error": str(error)})
