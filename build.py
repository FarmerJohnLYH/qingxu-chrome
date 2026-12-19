"""Reproducible, allow-listed Chrome ZIP. Run with Python 3."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
from hashlib import sha256
import json
root=Path(__file__).resolve().parent
ext=root/'extension'
manifest=json.loads((ext/'manifest.json').read_text('utf-8'))
files=sorted(['manifest.json','worker.js','content.js','popup.html','popup.js','popup.css',*manifest['icons'].values()])
actual=sorted(str(p.relative_to(ext).as_posix()) for p in ext.rglob('*') if p.is_file())
assert files==actual and not any(p.is_symlink() for p in ext.rglob('*'))
out=root/('Qingxu-'+manifest['version']+'.zip')
with ZipFile(out,'w') as z:
    for name in files:
        info=ZipInfo(name,date_time=(2026,12,19,0,0,0))
        info.external_attr=0o100644 << 16
        z.writestr(info,(ext/name).read_bytes(),compress_type=ZIP_DEFLATED,compresslevel=9)
with ZipFile(out) as z:
    assert z.testzip() is None
    for f in files:
        assert z.read(f)==(ext/f).read_bytes()
print(sha256(out.read_bytes()).hexdigest(),out.name)
