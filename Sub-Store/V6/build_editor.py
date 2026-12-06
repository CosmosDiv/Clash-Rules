from pathlib import Path
import json

ROOT = Path(__file__).resolve().parent
template = (ROOT / "editor/index.html").read_text()
css = (ROOT / "editor/styles.css").read_text()
engine = (ROOT / "src/group_engine.js").read_text()
logic = (ROOT / "src/p5_logic.js").read_text()
app = (ROOT / "editor/app.js").read_text()
a2 = (ROOT / "fixtures/synthetic_a2.json").read_text().strip()
config = (ROOT / "fixtures/synthetic_group_config.js").read_text()
marker = "/* P3_GROUP_CONFIG_BEGIN */"
config = config[config.index(marker):]
for placeholder, value in {
    "__CSS__": css,
    "__ENGINE__": engine,
    "__LOGIC__": logic,
    "__APP__": app,
    "__FIXTURE_A2__": a2,
    "__FIXTURE_CONFIG__": json.dumps(config),
}.items():
    template = template.replace(placeholder, value)
(ROOT / "SubStore-Editor.html").write_text(template)
print(f"built=SubStore-Editor.html bytes={(ROOT / 'SubStore-Editor.html').stat().st_size}")
