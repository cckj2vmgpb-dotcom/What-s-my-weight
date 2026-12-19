"""Builds both versions from src/: index.html (claude.ai artifact) and docs/ (hosted home screen app, served by GitHub Pages)."""
import os, shutil, sys, hashlib
here = os.path.dirname(os.path.abspath(__file__))
src = sys.argv[1] if len(sys.argv) > 1 else os.path.join(here, 'src')
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(here, 'docs')
rd = lambda p: open(p, encoding='utf-8').read()
s = rd(os.path.join(src, 'shell.html'))
for k, f in [('ENGINE', 'engine'), ('LIBRARY', 'library'), ('APP', 'app')]:
    s = s.replace('/*%s*/' % k, rd(os.path.join(src, f + '.js')), 1)
h = os.path.join(here, 'hosted')
hosted = s.replace('</head>', rd(os.path.join(h, 'head.html')) + '</head>', 1)
hosted = hosted.replace('<meta name="viewport" content="width=device-width,initial-scale=1">', '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">', 1)
os.makedirs(out, exist_ok=True)
open(os.path.join(out, 'index.html'), 'w', encoding='utf-8').write(hosted)
ver = hashlib.sha1(hosted.encode() + rd(os.path.join(h, 'hosted.js')).encode()).hexdigest()[:10]
for f in ['hosted.js', 'config.js', 'supabase.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png']:
    shutil.copy(os.path.join(h, f), os.path.join(out, f))
open(os.path.join(out, 'sw.js'), 'w').write(rd(os.path.join(h, 'sw.js')).replace('__VERSION__', ver))
open(os.path.join(out, '.nojekyll'), 'w').close()
print('built', out, ver)
