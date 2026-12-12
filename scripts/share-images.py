"""
Картинки товаров для поиска и превью ссылок (Google, Яндекс, Telegram, WhatsApp, Instagram).

Фото товаров на сайте — прозрачные WebP. Поисковики и мессенджеры лучше понимают JPG на светлом фоне
и просят несколько пропорций (Google: 1:1, 4:3 и 16:9). Скрипт берёт главное фото каждого товара
(image в src/lib/products.ts) и делает:
  public/images/share/<id>-1x1.jpg   1200×1200
  public/images/share/<id>-4x3.jpg   1200×900
  public/images/share/<id>-16x9.jpg  1200×675  (превью ссылок)
и список товаров с такими картинками — src/lib/shareImages.ts.

Запускать после добавления товара или замены главного фото:  python scripts/share-images.py
Нужен Pillow (pip install pillow).
"""
import re
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / 'public'
OUT = PUBLIC / 'images' / 'share'
BG = (227, 227, 224)  # photo #E3E3E0 — серый фон под фото товаров
SIZES = {'1x1': (1200, 1200), '4x3': (1200, 900), '16x9': (1200, 675)}
FILL = 0.84  # доля холста, которую занимает изделие

src = (ROOT / 'src' / 'lib' / 'products.ts').read_text(encoding='utf-8')
src = src[src.index('export const products'):]
items = re.findall(r"\{\s*id: '([^']+)',[^{}]*?image: '([^']+)'", src, re.S)
OUT.mkdir(parents=True, exist_ok=True)
done = []
for pid, image in items:
    path = PUBLIC / image.lstrip('/')
    if not path.exists() or path.suffix.lower() not in ('.webp', '.png', '.jpg', '.jpeg'):
        continue
    im = Image.open(path).convert('RGBA')
    bbox = im.getchannel('A').point(lambda a: 255 if a > 16 else 0).getbbox()
    obj = im.crop(bbox) if bbox else im
    for ratio, (w, h) in SIZES.items():
        s = min(w * FILL / obj.width, h * FILL / obj.height)
        o = obj.resize((round(obj.width * s), round(obj.height * s)), Image.LANCZOS)
        canvas = Image.new('RGBA', (w, h), BG + (255,))
        canvas.alpha_composite(o, ((w - o.width) // 2, (h - o.height) // 2))
        canvas.convert('RGB').save(OUT / f'{pid}-{ratio}.jpg', quality=88, optimize=True, progressive=True)
    done.append(pid)

ids = ', '.join(f"'{i}'" for i in sorted(done))
(ROOT / 'src' / 'lib' / 'shareImages.ts').write_text(
    '// Создаётся скриптом scripts/share-images.py — не править вручную.\n'
    '/** Товары, у которых есть JPG-картинки для поиска и превью: public/images/share/<id>-1x1|4x3|16x9.jpg */\n'
    f'export const SHARE_IMAGES: ReadonlySet<string> = new Set([{ids}]);\n',
    encoding='utf-8', newline='\n')
print('share images:', ', '.join(done))
