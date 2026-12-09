import Background from "@/components/background";
import Header from "@/components/header";
import { PATHS } from "@/constants/path";
import {
  isZaloTestMode,
  playerApi,
  profileApi,
  publicGameApi,
  type NewsArticle,
} from "@/services/api";
import { userService } from "@/services/user.services";
import bigBangOfferImg from "@/static/cusc-big-bang-offer.png";
import courseScheduleImg from "@/static/cusc-course-schedule-2026.png";
import iotCourseImg from "@/static/cusc-iot-course.png";
import { usePermissionStore } from "@/stores/permission";
import { useEffect, useState } from "react";
import { Page, useNavigate } from "zmp-ui";

const NEWS_IMAGE_ASSETS: Record<string, string> = {
  "asset:course-schedule-2026": courseScheduleImg,
  "asset:big-bang-offer": bigBangOfferImg,
  "asset:iot-course": iotCourseImg,
};

function getNewsImageSrc(imageUrl: string) {
  if (NEWS_IMAGE_ASSETS[imageUrl]) return NEWS_IMAGE_ASSETS[imageUrl];
  if (!imageUrl) return "";
  try {
    const url = new URL(imageUrl, window.location.origin);
    const apiImageKey = url.pathname.match(
      /\/api\/news\/images\/([^/]+)$/
    )?.[1];
    if (apiImageKey) {
      return NEWS_IMAGE_ASSETS[`asset:${apiImageKey}`] || "";
    }
    if (
      /^\/api\/news\/drive-images\/(?:[A-Za-z0-9_-]+|by-name)$/.test(
        url.pathname
      )
    ) {
      const localHosts = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
      return url.protocol === "https:" ||
        (url.protocol === "http:" && localHosts.has(url.hostname))
        ? url.toString()
        : "";
    }
    if (url.hostname === "drive.google.com") {
      const driveFileId =
        url.pathname.match(/^\/file\/d\/([^/]+)/)?.[1] ||
        url.searchParams.get("id");
      if (driveFileId) {
        return `https://drive.google.com/uc?export=view&id=${encodeURIComponent(
          driveFileId
        )}`;
      }
    }
    return url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

function formatPublishedAt(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium" }).format(date);
}

export default function HomePage() {
  const navigate = useNavigate();
  const { check: checkPermission, hasUserPhoneNumber } =
    usePermissionStore();
  const [hasRegistration, setHasRegistration] = useState(
    () => profileApi.hasRegistration()
  );
  const [news, setNews] = useState<NewsArticle[]>([]);
  const [loadingNews, setLoadingNews] = useState(true);
  const [newsError, setNewsError] = useState("");
  const [newsRetry, setNewsRetry] = useState(0);

  useEffect(() => {
    checkPermission();
  }, []);

  useEffect(() => {
    if (hasRegistration || isZaloTestMode() || !hasUserPhoneNumber) return;

    let active = true;
    userService
      .getPhoneNumber()
      .then((phone) => playerApi.loginByPhone(phone))
      .then(() => {
        if (active) setHasRegistration(true);
      })
      .catch((error) => {
        console.info(
          "No existing registration was found for the Zalo account:",
          error
        );
      });

    return () => {
      active = false;
    };
  }, [hasRegistration, hasUserPhoneNumber]);

  useEffect(() => {
    let active = true;
    setLoadingNews(true);
    setNewsError("");
    publicGameApi
      .news()
      .then((articles) => {
        if (active) setNews(articles);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setNewsError(
          error instanceof Error
            ? error.message
            : "Không thể tải tin tức. Vui lòng thử lại."
        );
      })
      .finally(() => {
        if (active) setLoadingNews(false);
      });

    return () => {
      active = false;
    };
  }, [newsRetry]);

  return (
    <Page
      hideScrollbar
      className="relative min-h-screen overflow-y-auto overflow-x-hidden bg-layer-layer_background_subtle pb-24"
    >
      <Background />
      <div className="relative">
        <Header />
        <main className="mx-4 space-y-4">
          <section className="rounded-2xl bg-gradient-to-br from-[#0068FF] to-[#2F80ED] p-5 text-white shadow-sm">
            <h1 className="text-xl font-bold">Tin tức CUSC</h1>
            <p className="mt-2 text-sm text-blue-50">
              Cập nhật hoạt động, thông báo và thông tin tuyển sinh mới nhất.
            </p>
            <button
              type="button"
              onClick={() =>
                navigate(hasRegistration ? PATHS.GAMES : PATHS.REGISTER)
              }
              className="mt-4 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-[#0068FF]"
            >
              {hasRegistration ? "Vào danh mục trò chơi" : "Đăng ký tư vấn"}
            </button>
          </section>

          <section aria-labelledby="news-heading">
            <h2
              id="news-heading"
              className="mb-3 text-lg font-bold text-gray-900"
            >
              Bài viết mới nhất
            </h2>
            {loadingNews ? (
              <p className="rounded-xl bg-white p-4 text-center text-sm text-gray-500">
                Đang tải tin tức...
              </p>
            ) : newsError ? (
              <div
                role="alert"
                className="rounded-xl bg-red-50 p-4 text-sm text-red-700"
              >
                <p>Không tải được tin tức từ Google Sheets: {newsError}</p>
                <button
                  type="button"
                  className="mt-2 font-semibold underline"
                  onClick={() => setNewsRetry((attempt) => attempt + 1)}
                >
                  Thử tải lại
                </button>
              </div>
            ) : news.length ? (
              <div className="space-y-8">
                {news.map((article) => {
                  const imageSrc = getNewsImageSrc(article.imageUrl);
                  return (
                    <article key={article.id}>
                      {imageSrc && (
                        <img
                          src={imageSrc}
                          alt=""
                          loading="lazy"
                          className="block max-h-80 w-full object-contain"
                        />
                      )}
                      <div className={imageSrc ? "pt-3" : ""}>
                        <h3 className="text-base font-bold text-gray-900">
                          {article.title}
                        </h3>
                        {article.publishedAt && (
                          <time
                            dateTime={article.publishedAt}
                            className="mt-1 block text-xs text-gray-500"
                          >
                            {formatPublishedAt(article.publishedAt)}
                          </time>
                        )}
                        {article.summary && (
                          <p className="mt-3 text-sm font-medium text-gray-700">
                            {article.summary}
                          </p>
                        )}
                        {article.content && (
                          <p className="mt-2 whitespace-pre-line text-sm leading-6 text-gray-600">
                            {article.content}
                          </p>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <p className="rounded-xl bg-white p-4 text-center text-sm text-gray-600">
                Hiện chưa có tin tức mới.
              </p>
            )}
          </section>
        </main>
      </div>
    </Page>
  );
}
