import SlotMachine from "@/components/slot-machine";
import Header from "@/components/header";
import Background from "@/components/background";
import { PATHS } from "@/constants/path";
import { profileApi } from "@/services/api";
import { useEffect } from "react";
import { Page, useNavigate } from "zmp-ui";

export default function WheelPage() {
  const navigate = useNavigate();

  useEffect(() => {
    if (!profileApi.hasRegistration()) {
      navigate(PATHS.HOME, { replace: true });
    }
  }, []);

  return (
    <Page
      hideScrollbar
      className="relative overflow-y-scroll overflow-x-hidden bg-gradient-to-b from-[#EAF3FF] to-white pb-36"
    >
      <Background />
      <main className="relative z-10 mx-auto max-w-lg px-4 pb-8">
        <button
          type="button"
          aria-label="Quay lại trang chủ"
          className="mt-12 flex h-11 w-11 items-center justify-center rounded-full border border-white/80 bg-white/80 text-[#0068FF] shadow-sm transition hover:bg-white"
          onClick={() => navigate(PATHS.HOME)}
        >
          <svg
            aria-hidden="true"
            className="h-6 w-6"
            viewBox="0 0 24 24"
            fill="none"
          >
            <path
              d="m15 18-6-6 6-6"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2.5"
            />
          </svg>
        </button>
        <Header className="!mt-1 px-0 py-1" />
        <TitleSection />
        <SlotMachine />
        <RuleNoteSection />
      </main>
    </Page>
  );
}

function TitleSection() {
  return (
    <header className="mt-4 rounded-3xl border border-white/80 bg-white/65 px-4 py-5 text-center shadow-sm backdrop-blur">
      <span className="inline-flex rounded-full bg-blue-50 px-3 py-1 text-[10px] font-extrabold tracking-[0.16em] text-[#0068FF]">
        THỬ VẬN MAY
      </span>
      <h1 className="mt-3 text-2xl font-black leading-tight text-[#0755B8] sm:text-3xl">
        VÒNG QUAY MAY MẮN
      </h1>
      <p className="mx-auto mt-2 max-w-xs text-sm leading-5 text-gray-600">
        Chạm quay và khám phá phần quà dành cho bạn
      </p>
    </header>
  );
}

function RuleNoteSection() {
  return (
    <section className="mt-5 rounded-2xl border border-white/80 bg-white/80 p-4 shadow-sm backdrop-blur">
      <h2 className="font-bold text-[#0755B8]">Thể lệ tham gia</h2>
      <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-5 text-gray-600">
        <li>
          Vòng quay có các ô được đánh số theo thứ tự và chia xác suất ngang
          nhau.
        </li>
        <li>Kết quả được máy chủ xác định và lưu sau mỗi lượt quay.</li>
        <li>Thông tin phần thưởng do quản trị viên cấu hình.</li>
      </ul>
    </section>
  );
}
