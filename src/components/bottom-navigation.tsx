import { PATHS } from "@/constants/path";
import { useLocation, useNavigate } from "zmp-ui";

type NavigationIconName = "home" | "game" | "profile" | "settings";

const items: Array<{ label: string; path: string; icon: NavigationIconName }> = [
  { label: "Trang chủ", path: PATHS.HOME, icon: "home" },
  { label: "Game", path: PATHS.GAMES, icon: "game" },
  { label: "Cá nhân", path: PATHS.PROFILE, icon: "profile" },
  { label: "Quản trị", path: PATHS.ADMIN, icon: "settings" },
];

function NavigationIcon({ name }: { name: NavigationIconName }) {
  const paths: Record<NavigationIconName, string> = {
    home: "M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
    game: "M6 9h12a4 4 0 0 1 3.8 5.2l-.8 2.5a2 2 0 0 1-3.3.8L15 15H9l-2.7 2.5a2 2 0 0 1-3.3-.8l-.8-2.5A4 4 0 0 1 6 9zm2 2v4m-2-2h4m6-1h.01M18 14h.01",
    profile:
      "M20 21a8 8 0 0 0-16 0M12 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
    settings:
      "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm0-6v3m0 14v3m10-10h-3M5 12H2m17.07-7.07-2.12 2.12M7.05 16.95l-2.12 2.12m14.14 0-2.12-2.12M7.05 7.05 4.93 4.93",
  };

  return (
    <svg
      className="h-5 w-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export default function BottomNavigation() {
  const { pathname } = useLocation();
  const navigate = useNavigate();

  return (
    <nav className="app-bottom-nav" aria-label="Điều hướng chính">
      {items.map((item) => {
        const active =
          item.path === PATHS.HOME
            ? [PATHS.HOME, PATHS.REGISTER].includes(pathname)
            : item.path === PATHS.GAMES
              ? [
                  PATHS.GAMES,
                  PATHS.REWARD,
                  PATHS.WHEEL,
                  PATHS.PUZZLE,
                  PATHS.VOUCHER,
                ].includes(pathname)
            : pathname.startsWith(item.path);

        return (
          <button
            key={item.path}
            type="button"
            className={`app-bottom-nav__item${active ? " is-active" : ""}`}
            aria-current={active ? "page" : undefined}
            onClick={() => navigate(item.path)}
          >
            <span className="app-bottom-nav__icon">
              <NavigationIcon name={item.icon} />
            </span>
            <span>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
