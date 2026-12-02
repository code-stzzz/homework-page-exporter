"""Build a dependency-free, local-install ZIP; never include node_modules or student data."""
from pathlib import Path
import json
import re
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parent
extension = root / "homework-exporter"
manifest = json.loads((extension / "manifest.json").read_text(encoding="utf-8"))
required = [manifest["side_panel"]["default_path"], *manifest["icons"].values(), manifest["background"]["service_worker"], "sidebar-service.js", "batch-service.js", "batch-list.js", "archive.js", "library.html", "auto-source.js", "detail-extractor.js", "editor-reader.js", "extractor.js", "source-recovery-service.js", "source-recovery.html"]
for html in extension.glob("*.html"):
    required.extend(re.findall(r'(?:src|href)="([^"#]+)"', html.read_text(encoding="utf-8")))
for file in required:
    if not (extension / file).is_file():
        raise RuntimeError(f"Missing extension asset: {file}")
release = root / "releases" / f"作业页面导出-v{manifest['version']}-Edge.zip"
release.parent.mkdir(exist_ok=True)
with ZipFile(release, "w", ZIP_DEFLATED) as archive:
    for file in sorted(extension.rglob("*")):
        if file.is_file():
            archive.write(file, Path("homework-exporter") / file.relative_to(extension))
with ZipFile(release) as archive:
    assert archive.testzip() is None
print(release)
print(f"{release.stat().st_size:,} bytes; {sum(file.is_file() for file in extension.rglob('*'))} packaged files")
