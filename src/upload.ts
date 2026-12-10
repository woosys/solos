import type { Upload } from "./types";

// 폰에서 호스트로 파일을 올린다. 큰 영상도 있어 진행률을 받으려고 XHR을 쓴다.
export function upload(
  file: File,
  onProgress?: (done: number) => void,
): Promise<Upload> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("PUT", "/api/uploads?name=" + encodeURIComponent(file.name));
    x.setRequestHeader("Content-Type", "application/octet-stream");
    x.upload.onprogress = (e) =>
      e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => {
      let d: any;
      try {
        d = JSON.parse(x.responseText);
      } catch {}
      if (x.status < 300) resolve(d);
      else reject(new Error(d?.error || "올리지 못했어요."));
    };
    x.onerror = () =>
      reject(new Error("올리지 못했어요. 연결을 확인해 주세요."));
    x.send(file);
  });
}

// 여러 파일을 차례로 올린다. 진행 상황을 글로 알려 준다.
export async function uploadAll(
  files: File[],
  say: (text: string) => void,
): Promise<Upload[]> {
  const done: Upload[] = [];
  for (const [i, f] of files.entries())
    done.push(
      await upload(f, (p) =>
        say(
          `올리는 중${files.length > 1 ? ` ${i + 1}/${files.length}` : ""} · ${Math.round(p * 100)}%`,
        ),
      ),
    );
  return done;
}

export const size = (n: number) =>
  n < 1024
    ? `${n}B`
    : n < 1048576
      ? `${Math.round(n / 1024)}KB`
      : `${(n / 1048576).toFixed(1)}MB`;
