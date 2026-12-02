# 本机 C++ 作业反馈连接器

在 Edge 侧栏勾选「采集后在本机生成反馈」，即可把完成的批次交给本机 Python 程序。需要先注册一次连接器。连接器使用当前 Windows 用户的 Edge Native Messaging 配置，只允许所填的扩展 ID，报告保存在程序旁的 `runs` 目录。

1. 解压插件，在 `edge://extensions` 加载 `homework-exporter`，复制扩展详情中 32 位字母组成的 ID。
2. 在包含本说明的文件夹打开 PowerShell。系统需要可执行的 Python 3.10 或更新版本。执行下方脚本并按提示粘贴扩展 ID。

```powershell
& '.\安装本机反馈连接器.ps1'
```

3. 回到小码王 C++ 作业列表，打开插件侧栏，勾选「采集后在本机生成反馈」。也可以先采集，完成后点击「在本机生成反馈」。首次在 Edge 允许扩展与本机程序通信。

如果系统找到的 Python 不合适，可传入 `-PythonPath` 指定已安装的 `python.exe`。移动程序文件夹或换用扩展 ID 后，重新运行注册脚本。

主项目也可以直接处理已下载的批次 JSON。

```powershell
python -m homework_feedback from-browser-batch --input '.\原始批次.json' --output-dir '.\runs\浏览器作业'
```

每次本机处理会保留原始批次 JSON 和标准化数据，输出班级作业完成情况、逐人微信反馈草稿和精简短评。仅在有已提交且当前未通过的编程题缺少完整源码时生成待补充清单。
