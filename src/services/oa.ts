import { Events, events, openWebview } from "zmp-sdk/apis";

export async function openRecruitmentOa(url: string) {
  const parsedUrl = new URL(url);
  if (
    parsedUrl.protocol !== "https:" ||
    !["zalo.me", "oa.zalo.me"].includes(parsedUrl.hostname)
  ) {
    throw new Error("Đường dẫn OA CUSC chưa hợp lệ.");
  }

  if (!/zalo/i.test(navigator.userAgent)) {
    window.location.assign(parsedUrl.toString());
    return;
  }

  let onWebviewClosed: (() => void) | undefined;
  const webviewClosed = new Promise<void>((resolve) => {
    onWebviewClosed = () => resolve();
    events.once(Events.WebviewClosed, onWebviewClosed);
  });

  try {
    await openWebview({
      url: parsedUrl.toString(),
      config: { style: "normal" },
    });
  } catch (error) {
    if (onWebviewClosed) {
      events.off(Events.WebviewClosed, onWebviewClosed);
    }
    throw error;
  }
  await webviewClosed;
}
