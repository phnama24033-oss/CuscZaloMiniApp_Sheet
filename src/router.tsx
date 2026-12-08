import { PATHS } from "@/constants/path";
import { AnimationRoutes, Route, ZMPRouter } from "zmp-ui";
import HomePage from "./pages/home";
import RewardPage from "./pages/reward";
import VoucherPage from "./pages/voucher";
import WheelPage from "./pages/wheel";
import AdminPage from "./pages/admin";
import BottomNavigation from "./components/bottom-navigation";
import GamesPage from "./pages/games";
import ProfilePage from "./pages/profile";
import PuzzlePage from "./pages/puzzle";
import RegisterPage from "./pages/register";
import { isZaloTestMode, playerApi, profileApi } from "./services/api";
import { userService } from "./services/user.services";
import { usePermissionStore } from "./stores/permission";
import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "zmp-ui";

const routes = [
  { path: PATHS.HOME, element: <HomePage /> },
  { path: PATHS.REGISTER, element: <RegisterPage /> },
  { path: PATHS.REWARD, element: <RewardPage /> },
  { path: PATHS.GAMES, element: <GamesPage /> },
  { path: PATHS.PROFILE, element: <ProfilePage /> },
  { path: PATHS.WHEEL, element: <WheelPage /> },
  { path: PATHS.PUZZLE, element: <PuzzlePage /> },
  { path: PATHS.VOUCHER, element: <VoucherPage /> },
  { path: PATHS.ADMIN, element: <AdminPage /> },
];

function RegistrationGuard() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const registrationCheckStarted = useRef(false);

  useEffect(() => {
    if (pathname !== PATHS.HOME || registrationCheckStarted.current) return;
    registrationCheckStarted.current = true;

    if (profileApi.hasRegistration()) return;
    if (isZaloTestMode()) {
      navigate(PATHS.REGISTER);
      return;
    }

    let active = true;
    (async () => {
      try {
        await usePermissionStore.getState().check();
        if (!usePermissionStore.getState().hasUserPhoneNumber) {
          if (active) navigate(PATHS.REGISTER);
          return;
        }
        const phone = await userService.getPhoneNumber();
        await playerApi.loginByPhone(phone);
      } catch {
        if (active) navigate(PATHS.REGISTER);
      }
    })();

    return () => {
      active = false;
    };
  }, [pathname, navigate]);

  return null;
}

export default function AppRouter() {
  return (
    <ZMPRouter>
      <RegistrationGuard />
      <AnimationRoutes>
        {routes.map((route) => (
          <Route key={route.path} path={route.path} element={route.element} />
        ))}
      </AnimationRoutes>
      <BottomNavigation />
    </ZMPRouter>
  );
}
