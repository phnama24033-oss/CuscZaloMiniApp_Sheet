import Background from "@/components/background";
import Header from "@/components/header";
import RegisterForm from "@/components/register-form";
import { PATHS } from "@/constants/path";
import { Page, useNavigate } from "zmp-ui";

export default function RegisterPage() {
  const navigate = useNavigate();

  return (
    <Page
      hideScrollbar
      className="relative min-h-screen overflow-y-auto overflow-x-hidden bg-layer-layer_background_subtle pb-24"
    >
      <Background />
      <div className="relative">
        <Header />
        <main>
          <button
            type="button"
            aria-label="Quay lại tin tức"
            title="Quay lại tin tức"
            onClick={() => navigate(PATHS.HOME)}
            className="mx-4 mt-2 flex h-11 w-11 items-center justify-start text-[#0068FF]"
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
          <RegisterForm />
        </main>
      </div>
    </Page>
  );
}
