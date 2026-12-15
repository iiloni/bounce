import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import sharp from 'sharp';

const channels = ['stable', 'preview', 'dev'] as const;
const launcher = 'apps/web/android/app/src/main/res';
const suffix = (channel: (typeof channels)[number]) => (channel === 'stable' ? '' : `_${channel}`);

type Vector = { from: [number, number]; to: [number, number] };

const tokens = (channel: (typeof channels)[number]) =>
  readFile(`bounce-brand/${channel}/bounce-${channel}-tokens.json`, 'utf8').then(
    (text) =>
      JSON.parse(text) as {
        palette: Record<string, { rgb: [number, number, number] }>;
        gradientOverrides: { background: { vector?: Vector } };
      },
  );

test('each Android background runs its channel’s gradient along its vector, as the sources do', async () => {
  for (const channel of channels) {
    const { palette, gradientOverrides } = await tokens(channel);
    // Stable and dev keep the shared diagonal; preview runs left to right, as Catch's and Throw's.
    const horizontal = gradientOverrides.background.vector?.from[1] === 512;
    const { data, info } = await sharp(
      `${launcher}/mipmap-xhdpi/ic_launcher_background${suffix(channel)}.png`,
    )
      .raw()
      .toBuffer({ resolveWithObject: true });
    const pixel = (x: number, y: number) => {
      const start = (y * info.width + x) * info.channels;
      return [...data.subarray(start, start + 3)];
    };
    const last = info.width - 1;
    for (const [[x, y], color] of [
      [[0, horizontal ? last : 0], palette.backgroundStart!.rgb],
      [[last, horizontal ? 0 : last], palette.backgroundEnd!.rgb],
    ] as const) {
      assert(
        pixel(x, y).every((component, index) => Math.abs(component - color[index]!) <= 3),
        `${channel} background at ${x},${y}: ${pixel(x, y)} is not ${color}`,
      );
    }
    if (horizontal) {
      // A horizontal vector paints each column alike.
      assert.deepEqual(pixel(last, 0), pixel(last, last));
      assert.deepEqual(pixel(0, 0), pixel(0, last));
    } else {
      // The 45° vector paints both sides of the diagonal alike.
      assert.deepEqual(pixel(last, 0), pixel(0, last));
    }
  }
});

test('every channel’s favicon, PWA and launcher artwork is its own', async () => {
  for (const file of [
    'favicon-16x16.png',
    'favicon-48x48.png',
    'pwa-512x512.png',
    'maskable-512x512.png',
  ]) {
    const images = await Promise.all(
      channels.map((channel) =>
        readFile(`apps/web/public${channel === 'stable' ? '' : `/${channel}`}/${file}`),
      ),
    );
    assert.equal(new Set(images.map((bytes) => bytes.toString('base64'))).size, 3, file);
  }
  for (const name of ['ic_launcher', 'splash']) {
    const folder = name === 'splash' ? 'drawable' : 'mipmap';
    const images = await Promise.all(
      channels.map((channel) =>
        readFile(`${launcher}/${folder}-xhdpi/${name}${suffix(channel)}.png`),
      ),
    );
    assert.equal(new Set(images.map((bytes) => bytes.toString('base64'))).size, 3, name);
  }
});

test('ICO frames use the assigned display-size tiers and retain transparent corners', async () => {
  for (const channel of channels) {
    const base = `apps/web/public${channel === 'stable' ? '' : `/${channel}`}`;
    const ico = await readFile(`${base}/favicon.ico`);
    assert.equal(ico.readUInt16LE(2), 1);
    assert.equal(ico.readUInt16LE(4), 3);
    for (const [index, size] of [16, 32, 48].entries()) {
      const entry = 6 + index * 16;
      assert.equal(ico[entry], size);
      const length = ico.readUInt32LE(entry + 8);
      const offset = ico.readUInt32LE(entry + 12);
      const frame = ico.subarray(offset, offset + length);
      assert.deepEqual(frame, await readFile(`${base}/favicon-${size}x${size}.png`));
      const { data, info } = await sharp(frame).raw().toBuffer({ resolveWithObject: true });
      assert.equal(info.width, size);
      assert.equal(info.height, size);
      assert.equal(info.channels, 4);
      assert.equal(data[3], 0);
    }
  }
});

test('maskable and Apple icons are full bleed; adaptive and themed ink stays in the 66 dp safe circle', async () => {
  for (const channel of channels) {
    const base = `apps/web/public${channel === 'stable' ? '' : `/${channel}`}`;
    for (const file of ['maskable-512x512.png', 'apple-touch-icon.png']) {
      const { data } = await sharp(`${base}/${file}`).raw().toBuffer({ resolveWithObject: true });
      for (let index = 3; index < data.length; index += 4) assert.equal(data[index], 255);
    }
    const sources = [`${launcher}/mipmap-xhdpi/ic_launcher_foreground${suffix(channel)}.png`];
    if (channel === 'stable') sources.push(`${launcher}/mipmap-xhdpi/ic_launcher_monochrome.png`);
    for (const source of sources) {
      const { data, info } = await sharp(source).raw().toBuffer({ resolveWithObject: true });
      assert.equal(info.width, 216);
      assert.equal(info.height, 216);
      assert.equal(info.channels, 4);
      let painted = 0;
      for (let y = 0; y < 216; y++) {
        for (let x = 0; x < 216; x++) {
          if (data[(y * 216 + x) * 4 + 3]! <= 1) continue;
          painted++;
          assert(
            Math.hypot(x + 0.5 - 108, y + 0.5 - 108) < 66,
            `Ink outside adaptive safe zone: ${source}`,
          );
        }
      }
      assert(painted > 1000, `Foreground must contain artwork: ${source}`);
    }
  }
});

test('every flavor ships each channel launcher with its own background and foreground', async () => {
  for (const channel of channels) {
    for (const version of [26, 33]) {
      const xml = await readFile(
        `${launcher}/mipmap-anydpi-v${version}/ic_launcher${suffix(channel)}.xml`,
        'utf8',
      );
      assert.match(xml, new RegExp(`@mipmap/ic_launcher_background${suffix(channel)}"`));
      assert.match(xml, new RegExp(`@mipmap/ic_launcher_foreground${suffix(channel)}"`));
      assert.equal(xml.includes('@mipmap/ic_launcher_monochrome"'), version === 33);
    }
  }
  // A flavor's own ic_launcher* resources would replace main's stable choice in that flavor.
  for (const flavor of ['preview', 'dev']) {
    const resources = await readdir(`apps/web/android/app/src/${flavor}/res`);
    assert.deepEqual(
      resources.filter((name) => name.startsWith('mipmap')),
      [],
    );
  }
  // Bounce's rings and habit accent take the channel's color, as Throw's ribbons do.
  const foregrounds = await Promise.all(
    channels.map((channel) =>
      readFile(`${launcher}/mipmap-xhdpi/ic_launcher_foreground${suffix(channel)}.png`),
    ),
  );
  assert.equal(new Set(foregrounds.map((bytes) => bytes.toString('base64'))).size, 3);
});

test('the shared Android monochrome keeps transparent habit-detail knockouts', async () => {
  const { data } = await sharp(`${launcher}/mipmap-xxxhdpi/ic_launcher_monochrome.png`)
    .raw()
    .toBuffer({ resolveWithObject: true });
  // The circle's and the line's tile-local centers, turned by the canonical 10° rotation about
  // the tile's center and mapped by the supplied adaptive matrix to the 108 dp layer at 4×.
  for (const [localX, localY] of [
    [-55, -65],
    [4, 70],
  ]) {
    const radians = (10 * Math.PI) / 180;
    const x = 512 + localX! * Math.cos(radians) - localY! * Math.sin(radians);
    const y = 326 + localX! * Math.sin(radians) + localY! * Math.cos(radians);
    const px = Math.floor(((0.64 * x + 184.32) * 432) / 1024);
    const py = Math.floor(((0.64 * y + 185.6) * 432) / 1024);
    assert.equal(data[(py * 432 + px) * 4 + 3], 0);
  }
  // The tile around them is solid.
  const solid = Math.floor(((0.64 * 512 + 184.32) * 432) / 1024);
  const tile = Math.floor(((0.64 * 326 + 185.6) * 432) / 1024);
  assert.equal(data[(tile * 432 + solid) * 4 + 3], 255);
});

test('the status bar icon fills 20 dp of its 24 dp box, with its knockouts cut out', async () => {
  for (const [density, size] of [
    ['mdpi', 24],
    ['xxxhdpi', 96],
  ] as const) {
    const { data, info } = await sharp(`${launcher}/drawable-${density}/ic_stat_bounce.png`)
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.deepEqual([info.width, info.height, info.channels], [size, size, 4]);
    let [left, top, right, bottom]: number[] = [size, size, 0, 0];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (data[(y * size + x) * 4 + 3]! <= 8) continue;
        [left, top] = [Math.min(left, x), Math.min(top, y)];
        [right, bottom] = [Math.max(right, x + 1), Math.max(bottom, y + 1)];
      }
    }
    const dp = size / 24;
    // The mark is taller than wide: 20 dp tall, centered, as Android pads a small icon.
    assert(Math.abs(bottom - top - 20 * dp) <= 1, `${density}: ${bottom - top} px tall`);
    assert(Math.abs(top + bottom - size) <= 1, `${density}: not centered vertically`);
    assert(Math.abs(left + right - size) <= 1, `${density}: not centered horizontally`);
  }
  // Android paints a small icon's alpha alone: the circle and line must be holes in the tile.
  // The mono mark spans (160, 116) to (864, 894) of its canvas; its longer side maps to 20 dp.
  const { data } = await sharp(`${launcher}/drawable-xxxhdpi/ic_stat_bounce.png`)
    .raw()
    .toBuffer({ resolveWithObject: true });
  const side = (778 * 24) / 20;
  const toPixel = (x: number, y: number) => [
    Math.floor(((x - (1024 - side) / 2) * 96) / side),
    Math.floor(((y - (1010 - side) / 2) * 96) / side),
  ];
  const radians = (10 * Math.PI) / 180;
  for (const [localX, localY, alpha] of [
    [-55, -65, 0],
    [4, 70, 0],
    [0, 0, 255],
  ] as const) {
    const [px, py] = toPixel(
      512 + localX * Math.cos(radians) - localY * Math.sin(radians),
      326 + localX * Math.sin(radians) + localY * Math.cos(radians),
    );
    assert.equal(data[(py! * 96 + px!) * 4 + 3], alpha);
  }
});

test('flavors keep no placeholder launcher or splash artwork', async () => {
  const main = await readdir(launcher);
  assert(!main.includes('mipmap'), 'A density-free mipmap would shadow the generated icons.');
  assert(!main.includes('drawable'), 'The splash icons are the generated drawable PNGs.');
});
