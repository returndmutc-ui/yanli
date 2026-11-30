"""Buildless app packaging: copy only public assets into dist/."""
from pathlib import Path
import shutil

root = Path(__file__).resolve().parent
target = root / 'dist'
target.mkdir(exist_ok=True)
public = ['index.html', 'styles.css', 'app.js', 'core.js', 'seeds.js', 'pwa.js', 'sw.js', 'manifest.webmanifest', '.nojekyll']
for name in public:
    source = root / name
    if not source.is_file():
        raise SystemExit(f'Missing required public asset: {name}')
    shutil.copy2(source, target / name)
shutil.copytree(root / 'assets', target / 'assets', dirs_exist_ok=True)
data_target = target / 'data'
data_target.mkdir(exist_ok=True)
for name in ['catalog.json', 'updates.json']:
    shutil.copy2(root / 'data' / name, data_target / name)
print(f'Prepared {len(public)} app files and assets in {target}')
