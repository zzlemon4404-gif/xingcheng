from pathlib import Path
import re
d = Path('dist')
html = (d / 'index.html').read_text()
html = re.sub(r'<script type="module" crossorigin src="([^"]+)"></script>', lambda m: '<script type="module">'+(d/m[1]).read_text().replace('</script','<\\/script')+'</script>', html)
html = re.sub(r'<link rel="stylesheet" crossorigin href="([^"]+)">', lambda m: '<style>'+(d/m[1]).read_text()+'</style>', html)
Path('羽落星城_V2_Astryx_交互预览.html').write_text(html)
