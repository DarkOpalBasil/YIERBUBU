import type { Character } from './bearScene';
import { scene } from './bearScene';

// 拖拽时的「挂钩悬挂」动效：每张 webp 为 400×400、16 帧、每帧 100ms，无限循环。
// 两张贴图规格一致，挂钩顶部在贴图坐标 (288, 22)，主体挂在左下方。
const frameCount = 16;
const frameMs = 100;
const tile = 400;
const hookInTile = { x: 288, y: 22 };
// 与打字时角色等大：按头部宽度对齐。打字熊头部最宽处约 303（场景单位），
// 贴图头部最宽约 236px，故缩放 303 / 236 ≈ 1.28，让拖拽出的头部与坐姿打字时一致。
export const hangScale = 1.28;
const drawWidth = tile * hangScale;
const drawHeight = tile * hangScale;
// 把缩放到等大后的贴图居中放进场景，让悬挂动效出现在原本桌宠的位置。
const drawX = (scene.width - drawWidth) / 2;
const drawY = (scene.height - drawHeight) / 2;

const sources = {
  一二: new URL('./assets/hang-yier.webp', import.meta.url).href,
  布布: new URL('./assets/hang-bubu.webp', import.meta.url).href,
} as const satisfies Record<Character, string>;

interface HangSheet {
  frames: ImageBitmap[] | null;
  image: HTMLImageElement | null;
}

const sheets = new Map<Character, HangSheet>();

function loadFallback(sheet: HangSheet, character: Character): void {
  const image = new Image();
  image.src = sources[character];
  image.decode().then(() => {
    sheet.image = image;
  }).catch(() => {});
}

function sheetFor(character: Character): HangSheet {
  let sheet = sheets.get(character);
  if (!sheet) {
    sheet = { frames: null, image: null };
    sheets.set(character, sheet);
    // 首帧兜底：即使解码尚未完成，也能先显示一张静态图，避免拖拽时空白。
    loadFallback(sheet, character);
    if (typeof ImageDecoder === 'function') {
      void (async () => {
        try {
          const response = await fetch(sources[character]);
          const decoder = new ImageDecoder({ data: response.body!, type: 'image/webp' });
          // `ready` resolves once the track list is populated (its TS type is a no-arg
          // `Promise<void>`), after which `selectedTrack` is available.
          await decoder.tracks.ready;
          const track = decoder.tracks.selectedTrack;
          if (!track) return;
          const count = Math.min(frameCount, track.frameCount);
          const frames: ImageBitmap[] = [];
          for (let index = 0; index < count; index += 1) {
            const result = await decoder.decode({ frameIndex: index });
            // 转成不可变 ImageBitmap：独立于解码缓冲区，避免后续解码覆盖已存帧导致闪回/抖动；
            // 同时 ImageBitmap 在 Canvas2D 中必定可绘制（VideoFrame 在部分版本绘制失败）。
            frames.push(await createImageBitmap(result.image));
            result.image.close();
          }
          sheet.frames = frames;
        } catch {
          // createImageBitmap 或解码失败时保留首帧兜底静态图。
        }
      })();
    }
  }
  return sheet;
}

// 拖拽点（场景坐标）= 缩放居中后的绘制位置 + 挂钩在贴图内的真实坐标 × 缩放，
// 这样鼠标正好抓在钩子上，窗口也据此对齐光标。主体在挂钩左下方，完整落在画面内。
export const hangHook = {
  x: drawX + hookInTile.x * hangScale,
  y: drawY + hookInTile.y * hangScale,
};

// 绘制当前帧；elapsedMs 为拖拽开始的毫秒数。贴图缩放后居中绘制，主体与打字时角色等大。
// 帧尚未解码完成时，先用整张动图的首帧占位。
export function drawHangFrame(ctx: CanvasRenderingContext2D, character: Character, elapsedMs: number): void {
  const sheet = sheetFor(character);
  const frame = sheet.frames
    ? sheet.frames[Math.floor(Math.max(0, elapsedMs) / frameMs) % sheet.frames.length]
    : null;
  const image = frame ?? sheet.image;
  if (image) ctx.drawImage(image, drawX, drawY, drawWidth, drawHeight);
}
