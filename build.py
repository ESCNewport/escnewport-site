# Builds public/index.html from the studio app, with the escnewport.com adapter loaded first.
import re, pathlib
here = pathlib.Path(__file__).parent
src = (here / '../work/studio.html').read_text(encoding='utf-8')
shim = (here / 'shim.js').read_text(encoding='utf-8')
tag = '<script>\n' + shim + '\n</script>\n'
m = re.search(r'<head[^>]*>', src, re.I)
out = src[:m.end()] + '\n' + tag + src[m.end():] if m else tag + src
out = out.replace('<title>', '<title>', 1)
(here / 'public').mkdir(exist_ok=True)
(here / 'public/index.html').write_text(out, encoding='utf-8')
print('public/index.html', len(out.encode()) // 1024, 'KB')
