// 三次 Hermite 插值。每行依次为时间、各通道的值和对应的一阶导数。
export function sample(keys, time) {
  const n = (keys[0].length - 1) / 2;
  if (time <= keys[0][0]) return keys[0].slice(1, n + 1);
  if (time >= keys.at(-1)[0]) return keys.at(-1).slice(1, n + 1);
  const i = keys.findIndex(key => key[0] >= time);
  const a = keys[i - 1], b = keys[i];
  const span = b[0] - a[0], u = (time - a[0]) / span, v = 1 - u;
  const result = [];
  for (let j = 1; j <= n; j++) {
    result.push(a[j] + (b[j] - a[j]) * u * u * (1 + 2 * v)
      + span * u * v * (v * a[j + n] - u * b[j + n]));
  }
  return result;
}
