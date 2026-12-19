"""Build standalone deterministic DOM tests. This never modifies extension/."""
import pathlib
import shutil
import sys

here = pathlib.Path(__file__).resolve().parent
output = pathlib.Path(sys.argv[1] if len(sys.argv)>1 else here / 'browser-fixture').resolve()
if output == here or (here.parent/'extension') in (output, *output.parents):
    raise ValueError('Choose a dedicated test directory outside extension/')
output.mkdir(parents=True, exist_ok=True)
script = (here.parent/'extension'/'content.js').read_text('utf-8')
assert ':autofill' in script and 'e.isTrusted' in script
script = script.replace(':autofill', '[data-auto]').replace('e.isTrusted', 'trusted.has(e)')
script = script.replace('document.hasFocus()', 'focused()').replace('!isSecureContext','false')
script = script.replace('document.baseURI', 'location.href')
header = '''// GENERATED TEST COPY, never package it in the extension.
window.runFixture = function ({chrome, location, trusted, focused, setTimeout, clearTimeout,
                                setInterval, clearInterval, performance}) {
'''
(output/'fixture.js').write_text(header+script+'\n};\n','utf-8')
for name in ['dom.html','dom.js']:
    shutil.copyfile(here/name, output/name)
print('Open', output/'dom.html')
