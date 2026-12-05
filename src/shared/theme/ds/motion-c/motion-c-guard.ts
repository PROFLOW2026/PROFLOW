/** Pure gate for Design C decorative WebGL — testable without a browser. */
export function shouldRunMotionC(ds: string | undefined, reduceMotion: boolean): boolean {
  return ds === 'c' && reduceMotion === false;
}