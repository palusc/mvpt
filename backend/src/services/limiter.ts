/** Begrenzt gleichzeitige leichte ffmpeg-Aufgaben (Cover, Vorschaubilder), damit ein NAS nicht in die Knie geht. */
const MAX_PARALLEL = Math.max(1, Number(process.env.FFMPEG_PARALLEL) || 2);
let running = 0;
const waiting: Array<() => void> = [];

export async function limitFfmpeg<T>(job: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  running++;
  try {
    return await job();
  } finally {
    running--;
    waiting.shift()?.();
  }
}
