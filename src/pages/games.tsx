import Header from "@/components/header";
import { PATHS } from "@/constants/path";
import { profileApi, publicGameApi, type GameOption } from "@/services/api";
import { useEffect, useState } from "react";
import { Page, useNavigate, useSnackbar } from "zmp-ui";

export default function GamesPage() {
  const navigate = useNavigate();
  const { openSnackbar } = useSnackbar();
  const [games, setGames] = useState<GameOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasRegistration] = useState(() => profileApi.hasRegistration());

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const options = await publicGameApi.games();
        if (active) {
          setGames(
            options.some((game) => game.code === "puzzle")
              ? options
              : [
                  ...options,
                  {
                    id: -1,
                    code: "puzzle",
                    name: "Xếp hình",
                    description: "Ghép hình trong thời gian quy định",
                    iconUrl: null,
                    routePath: PATHS.PUZZLE,
                  },
                ]
          );
        }
      } catch (error) {
        if (!active) return;
        openSnackbar({
          icon: true,
          type: "error",
          text:
            error instanceof Error
              ? error.message
              : "Không thể tải danh sách trò chơi.",
          duration: 5000,
        });
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  return (
    <Page
      hideScrollbar
      className="relative min-h-screen overflow-x-hidden overflow-y-auto bg-[#1678F2] pb-24"
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="absolute inset-0"
          style={{
            backgroundImage:
              "radial-gradient(ellipse at 18% 35%, rgba(255,255,255,.62), transparent 34%), radial-gradient(ellipse at 92% 70%, rgba(247,118,255,.75), transparent 32%), linear-gradient(145deg, #0879f9 6%, #3886f4 52%, #6656eb 100%)",
          }}
        />
        <div
          className="absolute inset-x-[-30%] bottom-[-18%] h-[44%] origin-bottom opacity-50"
          style={{
            transform: "perspective(360px) rotateX(58deg)",
            backgroundImage:
              "linear-gradient(rgba(255,255,255,.42) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.42) 1px, transparent 1px)",
            backgroundSize: "30px 30px",
          }}
        />
        <span className="absolute left-[12%] top-[25%] h-2 w-2 rounded-full bg-white shadow-[0_0_16px_5px_rgba(255,255,255,.8)]" />
        <span className="absolute right-[12%] top-[42%] h-1.5 w-1.5 rounded-full bg-white shadow-[0_0_14px_4px_rgba(255,255,255,.8)]" />
      </div>
      <main className="relative mx-auto max-w-lg px-4 pb-8">
        <Header />
        <header className="pt-2 text-center">
          <h1 className="text-3xl font-black uppercase tracking-wide text-yellow-300 drop-shadow-[0_3px_0_#0755b8]">
            Mini game
          </h1>
          <p className="mx-auto mt-3 max-w-sm rounded-xl bg-[#FFE600] px-4 py-2.5 text-base font-semibold text-gray-900 shadow-md">
            {hasRegistration
              ? "Chọn trò chơi bạn muốn tham gia"
              : "Đăng nhập hoặc đăng ký để mở khóa trò chơi"}
          </p>
        </header>
        {!hasRegistration && (
          <section className="mt-4 rounded-2xl border border-white/70 bg-white/85 p-4 text-center shadow-lg backdrop-blur">
            <p className="text-sm leading-5 text-gray-700">
              Bạn có thể xem danh sách trò chơi. Hãy đăng nhập hoặc đăng ký
              trước khi bắt đầu chơi.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => navigate(PATHS.HOME)}
                className="rounded-xl border border-[#0068FF] px-3 py-2 text-sm font-semibold text-[#0068FF]"
              >
                Đăng nhập
              </button>
              <button
                type="button"
                onClick={() => navigate(PATHS.REGISTER)}
                className="rounded-xl bg-[#0068FF] px-3 py-2 text-sm font-semibold text-white"
              >
                Đăng ký
              </button>
            </div>
          </section>
        )}
        {loading ? (
          <p className="py-8 text-center text-sm font-semibold text-white">
            Đang tải trò chơi...
          </p>
        ) : games.length ? (
          <div className="mt-6 grid gap-4">
            {games.map((game) => (
              <button
                key={game.id}
                type="button"
                disabled={!hasRegistration}
                className={`flex min-h-[238px] flex-col items-center justify-center rounded-[28px] border border-white/80 bg-white/85 p-5 text-center shadow-xl backdrop-blur-md transition ${
                  hasRegistration
                    ? "hover:-translate-y-0.5 hover:bg-white/95"
                    : "cursor-not-allowed opacity-75"
                }`}
                onClick={() => {
                  if (hasRegistration) {
                    navigate(
                      game.code === "puzzle" ? PATHS.PUZZLE : game.routePath
                    );
                  }
                }}
              >
                {game.iconUrl ? (
                  <img
                    className="h-28 w-28 rounded-2xl object-cover"
                    src={game.iconUrl}
                    alt=""
                  />
                ) : (
                  <GameArtwork code={game.code} />
                )}
                <span className="mt-4 text-2xl font-black uppercase text-[#0755B8]">
                  {game.name}
                </span>
                {game.description && (
                  <span className="mt-1 text-sm text-[#1768D1]">
                    {game.description}
                  </span>
                )}
                {!hasRegistration && (
                  <span className="mt-2 rounded-full bg-blue-50 px-2 py-1 text-xs font-semibold text-[#0068FF]">
                    Đăng nhập để chơi
                  </span>
                )}
              </button>
            ))}
          </div>
        ) : (
          <p className="mt-6 rounded-xl bg-white/85 p-4 text-center text-sm text-gray-700">
            Hiện chưa có trò chơi khả dụng.
          </p>
        )}
      </main>
    </Page>
  );
}

function GameArtwork({ code }: { code: string }) {
  if (code === "lucky_wheel") {
    return (
      <span
        className="relative flex h-32 w-32 items-center justify-center rounded-full border-[6px] border-yellow-400 shadow-[0_6px_12px_rgba(15,23,42,.25)]"
        style={{
          background:
            "conic-gradient(#0755b8 0deg 45deg, #12a9e3 45deg 90deg, #a71920 90deg 135deg, #ed1c2e 135deg 180deg, #f3b81b 180deg 225deg, #ffed18 225deg 270deg, #e6c18a 270deg 315deg, #252525 315deg 360deg)",
        }}
        aria-hidden="true"
      >
        <span className="absolute -top-2 left-1/2 h-0 w-0 -translate-x-1/2 border-x-[9px] border-b-[16px] border-x-transparent border-b-[#0068FF]" />
        <span className="flex h-12 w-12 items-center justify-center rounded-full border-4 border-blue-100 bg-white text-[#0068FF]">
          <svg
            className="h-7 w-7"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.8"
          >
            <path d="M4 9h16v12H4zM2 5h20v4H2zm10 4v12M12 5H8a2 2 0 1 1 2-2c0 2 2 2 2 2zm0 0h4a2 2 0 1 0-2-2c0 2-2 2-2 2z" />
          </svg>
        </span>
      </span>
    );
  }

  if (code === "puzzle") {
    return (
      <span
        className="grid h-32 w-32 grid-cols-2 items-center justify-items-center gap-1"
        aria-hidden="true"
      >
        {["#FFD91A", "#0879F9", "#0879F9", "#FFD91A"].map((color, index) => (
          <svg
            key={index}
            className={`h-[58px] w-[58px] drop-shadow-[0_4px_3px_rgba(15,23,42,.25)] ${
              index % 2 ? "rotate-12" : "-rotate-12"
            }`}
            viewBox="0 0 24 24"
            fill={color}
            stroke="white"
            strokeLinejoin="round"
            strokeWidth="0.8"
          >
            <path d="M7 3h3a2 2 0 1 1 4 0h3a2 2 0 0 1 2 2v3a2 2 0 1 0 0 4v3a2 2 0 0 1-2 2h-3a2 2 0 1 0-4 0H7a2 2 0 0 1-2-2v-3a2 2 0 1 0 0-4V5a2 2 0 0 1 2-2z" />
          </svg>
        ))}
      </span>
    );
  }

  return (
    <span
      className="flex h-28 w-28 items-center justify-center rounded-2xl bg-blue-50 text-[#0068FF]"
      aria-hidden="true"
    >
      <GameIcon code={code} />
    </span>
  );
}

function GameIcon({ code }: { code: string }) {
  return (
    <svg
      className="h-16 w-16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.7"
      aria-hidden="true"
    >
      {code === "lucky_wheel" ? (
        <>
          <circle cx="12" cy="10" r="7" />
          <path d="M12 3v14m-6.1-10.5 12.2 7m0-7-12.2 7M8 21h8m-4-4v4" />
          <circle cx="12" cy="10" r="1" fill="currentColor" />
        </>
      ) : code === "puzzle" ? (
        <path d="M9 3h2a2 2 0 1 1 4 0h2a2 2 0 0 1 2 2v3a2 2 0 1 0 0 4v3a2 2 0 0 1-2 2h-3a2 2 0 1 0-4 0H7a2 2 0 0 1-2-2v-3a2 2 0 1 0 0-4V5a2 2 0 0 1 2-2z" />
      ) : (
        <path d="M7 8h10a4 4 0 0 1 3.8 5.2l-.8 2.5a2 2 0 0 1-3.3.8L15 14H9l-1.7 2.5a2 2 0 0 1-3.3-.8l-.8-2.5A4 4 0 0 1 7 8zm1 3v3m-1.5-1.5h3M16 12h.01M18 14h.01" />
      )}
    </svg>
  );
}
