// 휴대폰에서 터미널에 바로 칠 때 쓰는 입력 계산.
// 아이폰 한글은 앞 글자를 고쳐 가며 조합한다(ㅇ → 오 → 온). 입력칸의 이전 값과 지금 값을
// 비교해, 달라진 만큼 지우기(DEL)를 보내고 새 글자를 보낸다.
export function typed(before: string, after: string): string {
  const a = Array.from(before),
    b = Array.from(after);
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  return (
    "\x7f".repeat(a.length - p) + b.slice(p).join("").replace(/\r?\n/g, "\r")
  );
}
// 다음 글자와 합쳐질 수 있는 한글(자모·완성형)이면 입력칸을 비우지 않는다.
export const isHangul = (c: string) => /[ᄀ-ᇿ㄰-㆏가-힣]/.test(c);
