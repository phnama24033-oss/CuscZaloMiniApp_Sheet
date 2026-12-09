import Background from "@/components/background";
import Header from "@/components/header";
import cuscLogo from "@/static/cusc-logo.png";
import { PATHS } from "@/constants/path";
import {
  adminApi,
  type AdminStats,
  type InterestOption,
  type PlayerRecord,
  type WheelOption,
  type PuzzleGameConfig,
  type PuzzleDriveImageOption,
  getApiBaseUrl,
} from "@/services/api";
import { useEffect, useState } from "react";
import { downloadFile } from "zmp-sdk/apis";
import { Page, useNavigate, useSnackbar } from "zmp-ui";

const ADMIN_TOKEN_KEY = "cusc-zalo-mini-app-admin-token";
const MAX_ZMP_DOWNLOAD_BASE64_LENGTH = 7_000_000;
type AdminTab = "reports" | "settings";

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("Không thể đọc nội dung file Excel."));
        return;
      }
      const separatorIndex = reader.result.indexOf(",");
      if (separatorIndex === -1) {
        reject(new Error("Dữ liệu file Excel không đúng định dạng."));
        return;
      }
      resolve(reader.result.slice(separatorIndex + 1));
    };
    reader.onerror = () =>
      reject(reader.error || new Error("Không thể đọc nội dung file Excel."));
    reader.readAsDataURL(blob);
  });
}

function formatDate(value: string | null) {
  if (!value) return "Chưa chơi";
  return new Intl.DateTimeFormat("vi-VN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatDateInput(value: string) {
  if (!value) return "Chọn ngày";
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function adjustQuantity(value: string, delta: number) {
  const current = value === "" ? 0 : Number(value);
  if (!Number.isSafeInteger(current)) return value;
  return String(Math.max(0, current + delta));
}

export default function AdminPage() {
  const navigate = useNavigate();
  const { openSnackbar } = useSnackbar();
  const [activeTab, setActiveTab] = useState<AdminTab>("reports");
  const [token, setToken] = useState("");
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [players, setPlayers] = useState<PlayerRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState("");
  const [exportStartDate, setExportStartDate] = useState("");
  const [exportEndDate, setExportEndDate] = useState("");
  const [error, setError] = useState("");
  const [oaUrl, setOaUrl] = useState("");
  const [savingOa, setSavingOa] = useState(false);
  const [oaSaveMessage, setOaSaveMessage] = useState("");
  const [interests, setInterests] = useState<InterestOption[]>([]);
  const [wheelSlots, setWheelSlots] = useState<WheelOption[]>([]);
  const [newInterest, setNewInterest] = useState("");
  const [editingInterestId, setEditingInterestId] = useState<number | null>(
    null
  );
  const [editingInterestName, setEditingInterestName] = useState("");
  const [newWheelLabel, setNewWheelLabel] = useState("");
  const [newWheelIsReward, setNewWheelIsReward] = useState(true);
  const [newWheelQuantity, setNewWheelQuantity] = useState("");
  const [editingWheelId, setEditingWheelId] = useState<number | null>(null);
  const [editingWheelLabel, setEditingWheelLabel] = useState("");
  const [editingWheelIsReward, setEditingWheelIsReward] = useState(true);
  const [editingWheelQuantity, setEditingWheelQuantity] = useState("");
  const [wheelSpinLimit, setWheelSpinLimit] = useState(1);
  const [savingWheelSettings, setSavingWheelSettings] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{
    type: "interest" | "wheel";
    id: number;
  } | null>(null);
  const [puzzleConfig, setPuzzleConfig] = useState<PuzzleGameConfig | null>(null);
  const [puzzleCooldown, setPuzzleCooldown] = useState(600);
  const [puzzleDriveImages, setPuzzleDriveImages] = useState<
    PuzzleDriveImageOption[] | null
  >(null);
  const [selectedDriveImageIds, setSelectedDriveImageIds] = useState<string[]>(
    []
  );
  const [loadingPuzzleDrive, setLoadingPuzzleDrive] = useState(false);
  const [savingPuzzle, setSavingPuzzle] = useState(false);

  async function loadAdminData(
    adminToken: string,
    requestedPage: number,
    search: string
  ) {
    setLoading(true);
    setError("");
    try {
      const [nextStats, result, nextInterests, nextWheel, oaConfig, nextPuzzle] = await Promise.all([
        adminApi.stats(adminToken),
        adminApi.players(adminToken, requestedPage, search),
        adminApi.interests(adminToken),
        adminApi.wheel(adminToken),
        adminApi.oaConfig(adminToken),
        adminApi.puzzleConfig(adminToken),
      ]);
      setStats(nextStats);
      setPlayers(result.players);
      setTotal(result.total);
      setPage(result.page);
      setInterests(nextInterests);
      setWheelSlots(nextWheel);
      setOaUrl(oaConfig.oaUrl || "");
      setPuzzleConfig(nextPuzzle);
      setPuzzleCooldown(nextPuzzle.cooldownSeconds);
      sessionStorage.setItem(ADMIN_TOKEN_KEY, adminToken);

      try {
        const wheelSettings = await adminApi.wheelSettings(adminToken);
        setWheelSpinLimit(wheelSettings.limit);
      } catch {
        setWheelSpinLimit(1);
      }
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Không thể tải dữ liệu quản trị."
      );
      if (
        requestError instanceof Error &&
        (requestError.message === "Admin authentication required." ||
          requestError.message.includes("(401)"))
      ) {
        sessionStorage.removeItem(ADMIN_TOKEN_KEY);
        setStats(null);
        setError("Sai mật khẩu quản trị. Vui lòng kiểm tra và thử lại.");
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const savedToken = sessionStorage.getItem(ADMIN_TOKEN_KEY);
    if (savedToken) {
      setToken(savedToken);
      void loadAdminData(savedToken, 1, "");
    }
  }, []);

  function handleConnect(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void loadAdminData(token.trim(), 1, query);
  }

  function handleSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void loadAdminData(token, 1, query.trim());
  }

  function disconnect() {
    sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    setToken("");
    setStats(null);
    setPlayers([]);
    setTotal(0);
    setInterests([]);
    setWheelSlots([]);
    setOaUrl("");
    setOaSaveMessage("");
    setError("");
  }

  async function saveOaConfig(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingOa(true);
    setError("");
    setOaSaveMessage("");
    try {
      const result = await adminApi.updateOaConfig(token, oaUrl.trim());
      setOaUrl(result.oaUrl || "");
      setOaSaveMessage("Đã lưu OA tuyển sinh dùng chung.");
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Không thể lưu OA tuyển sinh."
      );
    } finally {
      setSavingOa(false);
    }
  }

  async function exportReport() {
    if (exportStartDate && exportEndDate && exportStartDate > exportEndDate) {
      setError("Ngày bắt đầu không được sau ngày kết thúc.");
      return;
    }
    setExporting(true);
    setError("");
    setExportMessage("");
    let requestingDeviceDownload = false;
    try {
      const report = await adminApi.exportReport(
        token,
        exportStartDate,
        exportEndDate
      );
      if (/zalo/i.test(navigator.userAgent)) {
        const fileBase64Data = await blobToBase64(report);
        if (fileBase64Data.length > MAX_ZMP_DOWNLOAD_BASE64_LENGTH) {
          throw new Error(
            "File Excel quá lớn để tải trong Zalo Mini App. Vui lòng xuất file trên trình duyệt máy tính."
          );
        }
        requestingDeviceDownload = true;
        await downloadFile({ fileBase64Data });
      } else {
        const url = URL.createObjectURL(report);
        const link = document.createElement("a");
        link.href = url;
        const range = exportStartDate || exportEndDate
          ? `${exportStartDate || "tat-ca"}-${exportEndDate || "hien-tai"}`
          : new Date().toISOString().slice(0, 10);
        link.download = `cusc-bao-cao-${range}.xlsx`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      setExportMessage("Đã tạo file Excel. Kiểm tra thư mục Tệp đã tải xuống trên thiết bị.");
    } catch (requestError) {
      const requestMessage =
        requestError instanceof Error
          ? requestError.message
          : "Không thể xuất báo cáo Excel.";
      setError(
        requestingDeviceDownload
          ? "Zalo không lưu được file. Chủ Mini App cần bật quyền downloadFile trong trang Quản lý ứng dụng Zalo, rồi mở lại Mini App."
          : requestMessage
      );
    } finally {
      setExporting(false);
    }
  }

  async function saveInterest(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      if (editingInterestId === null) {
        await adminApi.createInterest(token, newInterest.trim());
        setNewInterest("");
      } else {
        await adminApi.updateInterest(
          token,
          editingInterestId,
          editingInterestName.trim()
        );
        setEditingInterestId(null);
      }
      await loadAdminData(token, page, query);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Không thể lưu ngành quan tâm."
      );
    }
  }

  async function saveWheelSlot(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      if (editingWheelId === null) {
        await adminApi.createWheelSlot(
          token,
          newWheelLabel.trim(),
          newWheelIsReward,
          newWheelIsReward && newWheelQuantity !== ""
            ? Number(newWheelQuantity)
            : null
        );
        setNewWheelLabel("");
        setNewWheelQuantity("");
      } else {
        await adminApi.updateWheelSlot(
          token,
          editingWheelId,
          editingWheelLabel.trim(),
          editingWheelIsReward,
          editingWheelIsReward && editingWheelQuantity !== ""
            ? Number(editingWheelQuantity)
            : null
        );
        setEditingWheelId(null);
      }
      await loadAdminData(token, page, query);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Không thể lưu ô vòng quay."
      );
    }
  }

  async function saveWheelSettings(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingWheelSettings(true);
    setError("");
    try {
      const result = await adminApi.updateWheelSettings(
        token,
        wheelSpinLimit
      );
      setWheelSpinLimit(result.limit);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Không thể lưu giới hạn lượt quay."
      );
    } finally {
      setSavingWheelSettings(false);
    }
  }

  async function savePuzzleConfig(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingPuzzle(true);
    setError("");
    try {
      const nextConfig = await adminApi.updatePuzzleConfig(
        token,
        puzzleCooldown,
        null
      );
      setPuzzleConfig(nextConfig);
      setPuzzleCooldown(nextConfig.cooldownSeconds);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Không thể lưu cấu hình trò chơi xếp hình."
      );
    } finally {
      setSavingPuzzle(false);
    }
  }

  async function loadPuzzleDriveImages() {
    setLoadingPuzzleDrive(true);
    setError("");
    try {
      setPuzzleDriveImages(await adminApi.puzzleDriveImages(token));
      setSelectedDriveImageIds([]);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Không thể tải danh sách ảnh Google Drive."
      );
    } finally {
      setLoadingPuzzleDrive(false);
    }
  }

  async function importPuzzleDriveImages() {
    if (selectedDriveImageIds.length === 0) return;
    setSavingPuzzle(true);
    setError("");
    try {
      const result = await adminApi.importPuzzleDriveImages(
        token,
        selectedDriveImageIds
      );
      setPuzzleConfig(result.config);
      setPuzzleCooldown(result.config.cooldownSeconds);
      setPuzzleDriveImages((current) =>
        current?.map((image) =>
          selectedDriveImageIds.includes(image.id)
            ? { ...image, inSheet: true }
            : image
        ) ?? null
      );
      setSelectedDriveImageIds([]);
      openSnackbar({
        icon: true,
        type: "success",
        text: `Đã thêm ${result.importedCount} ảnh vào danh sách trò chơi.`,
        duration: 4000,
      });
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Không thể thêm ảnh từ Google Drive."
      );
    } finally {
      setSavingPuzzle(false);
    }
  }

  async function deletePuzzleImage(id: number) {
    setSavingPuzzle(true);
    setError("");
    try {
      const result = await adminApi.deletePuzzleImage(token, id);
      setPuzzleConfig(result.config);
      setPuzzleCooldown(result.config.cooldownSeconds);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Không thể xóa ảnh."
      );
    } finally {
      setSavingPuzzle(false);
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    try {
      if (pendingDelete.type === "interest") {
        await adminApi.deleteInterest(token, pendingDelete.id);
      } else {
        await adminApi.deleteWheelSlot(token, pendingDelete.id);
      }
      setPendingDelete(null);
      await loadAdminData(token, page, query);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Không thể xóa mục đã chọn."
      );
    }
  }

  return (
    <Page
      hideScrollbar
      className="relative overflow-y-scroll overflow-x-hidden bg-layer-layer_background_subtle pb-36"
    >
      <Background />
      <div className="relative admin-page">
        {!stats ? (
          <>
            <Header />
            <main className="mx-auto max-w-lg px-5 pb-32 pt-5">
              <section className="mx-auto w-full max-w-sm rounded-[32px] bg-gradient-to-br from-blue-300/70 via-white to-violet-200/80 p-px shadow-[0_24px_70px_rgba(27,65,125,0.16)]">
                <div className="relative overflow-hidden rounded-[31px] bg-white/90 p-6 backdrop-blur-xl">
                  <div
                    aria-hidden="true"
                    className="absolute -right-12 -top-16 h-40 w-40 rounded-full bg-blue-100/80 blur-3xl"
                  />
                  <div
                    aria-hidden="true"
                    className="absolute -bottom-20 -left-12 h-40 w-40 rounded-full bg-violet-100/70 blur-3xl"
                  />
                  <div className="relative mx-auto flex h-20 w-40 items-center justify-center rounded-2xl bg-white/90 px-2">
                    <img
                      src={cuscLogo}
                      alt="CUSC Computer Education"
                      className="h-full w-full object-contain"
                    />
                  </div>
                  <div className="relative mt-4 text-center">
                    <p className="text-[10px] font-extrabold tracking-[0.2em] text-[#0068FF]">
                      CUSC Computer Education
                    </p>
                    <h1 className="mt-2 text-2xl font-black text-[#123B70]">
                      Đăng nhập quản trị
                    </h1>
                    <p className="mt-2 text-sm leading-5 text-gray-600">
                      Đăng nhập để quản lý trò chơi và chiến dịch tuyển sinh.
                    </p>
                  </div>
                  <form onSubmit={handleConnect} className="mt-6">
                    <label
                      htmlFor="admin-token"
                      className="mb-2 block text-sm font-bold text-slate-700"
                    >
                      Mật khẩu quản trị
                    </label>
                    <input
                      id="admin-token"
                      type="password"
                      autoComplete="current-password"
                      value={token}
                      onChange={(event) => setToken(event.target.value)}
                      placeholder="Nhập mật khẩu của bạn"
                      className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3.5 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-[#1685FF] focus:bg-white focus:ring-4 focus:ring-blue-100"
                      required
                    />
                    <button
                      type="submit"
                      disabled={loading}
                      className="mt-4 w-full rounded-2xl bg-gradient-to-r from-[#1685FF] to-[#0755B8] px-4 py-3.5 text-sm font-extrabold text-white shadow-lg shadow-blue-200/70 transition hover:brightness-105 disabled:cursor-wait disabled:opacity-60"
                    >
                      {loading ? "Đang xác thực..." : "Đăng nhập"}
                    </button>
                  </form>
                </div>
              </section>
            </main>
          </>
        ) : (
          <>
            <Header />
            <main className="mx-4 pb-8">
          <div className="mb-5 flex items-start justify-between gap-3">
            <div>
              <p className="text-small text-gray-500">TỔNG QUAN</p>
              <h1 className="mt-1 text-2xl font-bold text-gray-900">
                Quản trị chiến dịch
              </h1>
            </div>
            <div className="flex flex-col items-end gap-2">
              <span className="rounded-full bg-[#EAF3FF] px-3 py-1 text-xs font-semibold text-[#0068FF]">
                {stats ? "Đã xác thực" : "Chưa kết nối"}
              </span>
              {stats && (
                <button
                  type="button"
                  onClick={disconnect}
                  className="text-xs font-medium text-[#0068FF]"
                >
                  Đăng xuất
                </button>
              )}
            </div>
          </div>

          {exportMessage && activeTab === "reports" && (
            <p role="status" className="mb-4 rounded-xl bg-green-50 p-3 text-sm text-green-700">
              {exportMessage}
            </p>
          )}

          {stats && (
            <div
              className="mb-5 grid grid-cols-2 rounded-xl bg-gray-100 p-1"
              role="tablist"
              aria-label="Các mục quản trị"
            >
              <button
                id="admin-tab-reports"
                type="button"
                role="tab"
                aria-selected={activeTab === "reports"}
                onClick={() => setActiveTab("reports")}
                className={`rounded-lg px-2 py-3 text-sm font-semibold transition ${
                  activeTab === "reports"
                    ? "bg-white text-[#0068FF] shadow-sm"
                    : "text-gray-600"
                }`}
              >
                Báo cáo & sinh viên
              </button>
              <button
                id="admin-tab-settings"
                type="button"
                role="tab"
                aria-selected={activeTab === "settings"}
                onClick={() => setActiveTab("settings")}
                className={`rounded-lg px-2 py-3 text-sm font-semibold transition ${
                  activeTab === "settings"
                    ? "bg-white text-[#0068FF] shadow-sm"
                    : "text-gray-600"
                }`}
              >
                Cấu hình OA & trò chơi
              </button>
            </div>
          )}

          {stats && (
            <>
              {activeTab === "reports" && (
                <div
                  id="admin-panel-reports"
                  role="tabpanel"
                  aria-labelledby="admin-tab-reports"
                >
              <section className="mb-5 grid grid-cols-3 gap-2">
                {[
                  { label: "Học sinh", value: stats.playerCount },
                  { label: "Lượt quay", value: stats.spinCount },
                  { label: "Giải thưởng", value: stats.rewardCount },
                ].map((stat) => (
                  <article
                    key={stat.label}
                    className="rounded-2xl bg-white p-3 shadow-sm"
                  >
                    <p className="text-xl font-bold text-[#0068FF]">
                      {stat.value.toLocaleString("vi-VN")}
                    </p>
                    <p className="mt-1 text-xs text-gray-500">{stat.label}</p>
                  </article>
                ))}
              </section>

              <section className="mb-3 rounded-2xl border border-gray-100 bg-white p-3 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-gray-900">
                      Khoảng thời gian
                    </h2>
                    <p className="mt-0.5 text-xs text-gray-500">
                      {exportStartDate || exportEndDate
                        ? `${exportStartDate ? formatDateInput(exportStartDate) : "Không giới hạn"} – ${exportEndDate ? formatDateInput(exportEndDate) : "Không giới hạn"}`
                        : "Tất cả dữ liệu"}
                    </p>
                  </div>
                  {(exportStartDate || exportEndDate) && (
                    <button
                      type="button"
                      onClick={() => {
                        setExportStartDate("");
                        setExportEndDate("");
                      }}
                      className="shrink-0 rounded-lg px-2 py-1 text-xs font-medium text-[#0068FF]"
                    >
                      Xóa lọc
                    </button>
                  )}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <label className="min-w-0 text-xs font-medium text-gray-600">
                    Từ ngày
                    <span className="relative mt-1 flex h-11 items-center gap-2 overflow-hidden rounded-lg border border-gray-200 bg-gray-50 px-3 text-[13px] font-normal text-gray-800 transition-colors focus-within:border-[#0068FF] focus-within:bg-white">
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        className="h-4 w-4 shrink-0 text-[#0068FF]"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                      >
                        <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
                        <path d="M7.5 3.5v3M16.5 3.5v3M3.5 9.5h17" />
                      </svg>
                      <span className={exportStartDate ? "" : "text-gray-400"}>
                        {formatDateInput(exportStartDate)}
                      </span>
                      <input
                        aria-label="Chọn ngày bắt đầu"
                        type="date"
                        value={exportStartDate}
                        max={exportEndDate || undefined}
                        onChange={(event) =>
                          setExportStartDate(event.target.value)
                        }
                        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                      />
                    </span>
                  </label>
                  <label className="min-w-0 text-xs font-medium text-gray-600">
                    Đến ngày
                    <span className="relative mt-1 flex h-11 items-center gap-2 overflow-hidden rounded-lg border border-gray-200 bg-gray-50 px-3 text-[13px] font-normal text-gray-800 transition-colors focus-within:border-[#0068FF] focus-within:bg-white">
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        className="h-4 w-4 shrink-0 text-[#0068FF]"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                      >
                        <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
                        <path d="M7.5 3.5v3M16.5 3.5v3M3.5 9.5h17" />
                      </svg>
                      <span className={exportEndDate ? "" : "text-gray-400"}>
                        {formatDateInput(exportEndDate)}
                      </span>
                      <input
                        aria-label="Chọn ngày kết thúc"
                        type="date"
                        value={exportEndDate}
                        min={exportStartDate || undefined}
                        onChange={(event) =>
                          setExportEndDate(event.target.value)
                        }
                        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                      />
                    </span>
                  </label>
                </div>
                <p className="mt-2 text-[11px] leading-4 text-gray-500">
                  Học sinh theo ngày đăng ký · lượt chơi theo ngày chơi.
                </p>
              </section>
              <button
                type="button"
                onClick={() => void exportReport()}
                disabled={exporting || loading}
                className="mb-5 flex w-full items-center justify-center gap-2 rounded-xl bg-[#0068FF] px-4 py-3 font-semibold text-white disabled:opacity-60"
              >
                <span aria-hidden="true">↓</span>
                {exporting ? "Đang tạo file Excel..." : "Xuất Excel học sinh & tổng kết"}
              </button>
                </div>
              )}

              {activeTab === "settings" && (
                <div
                  id="admin-panel-settings"
                  role="tabpanel"
                  aria-labelledby="admin-tab-settings"
                >
              <section className="mb-5 rounded-2xl bg-white p-4 shadow-sm">
                <h2 className="font-semibold text-gray-900">
                  OA tuyển sinh CUSC
                </h2>
                <p className="mt-1 text-xs leading-5 text-gray-500">
                  OA này được dùng chung cho tất cả học sinh sau khi đăng ký.
                </p>
                <form onSubmit={saveOaConfig} className="mt-3">
                  <label
                    htmlFor="recruitment-oa-url"
                    className="mb-1 block text-xs font-medium text-gray-600"
                  >
                    Đường dẫn OA
                  </label>
                  <input
                    id="recruitment-oa-url"
                    type="url"
                    value={oaUrl}
                    onChange={(event) => {
                      setOaUrl(event.target.value);
                      setOaSaveMessage("");
                    }}
                    placeholder="https://zalo.me/..."
                    className="w-full rounded-xl border border-gray-200 px-3 py-3 text-sm outline-none focus:border-[#0068FF]"
                    required
                  />
                  <button
                    type="submit"
                    disabled={savingOa || loading}
                    className="mt-3 w-full rounded-xl bg-[#0068FF] px-4 py-3 font-semibold text-white disabled:opacity-60"
                  >
                    {savingOa ? "Đang lưu..." : "Lưu OA tuyển sinh"}
                  </button>
                </form>
                {oaSaveMessage && (
                  <p role="status" className="mt-2 text-xs text-green-700">
                    {oaSaveMessage}
                  </p>
                )}
              </section>

              <section className="mb-5 rounded-2xl bg-white p-4 shadow-sm">
                <h2 className="font-semibold text-gray-900">
                  Quản lý ngành quan tâm
                </h2>
                <form onSubmit={saveInterest} className="mt-3 flex gap-2">
                  <input
                    value={
                      editingInterestId === null
                        ? newInterest
                        : editingInterestName
                    }
                    onChange={(event) =>
                      editingInterestId === null
                        ? setNewInterest(event.target.value)
                        : setEditingInterestName(event.target.value)
                    }
                    maxLength={100}
                    placeholder="Ví dụ: Lập trình viên quốc tế"
                    className="min-w-0 flex-1 rounded-xl border border-gray-200 px-3 py-2 text-sm outline-none focus:border-[#0068FF]"
                    required
                  />
                  <button
                    type="submit"
                    className="rounded-xl bg-[#0068FF] px-4 text-sm font-semibold text-white"
                  >
                    {editingInterestId === null ? "Thêm" : "Lưu"}
                  </button>
                </form>
                {editingInterestId !== null && (
                  <button
                    type="button"
                    onClick={() => setEditingInterestId(null)}
                    className="mt-2 text-xs text-gray-500"
                  >
                    Hủy sửa
                  </button>
                )}
                <div className="mt-3 divide-y divide-gray-100">
                  {interests.map((interest) => (
                    <div
                      key={interest.id}
                      className="flex items-center justify-between gap-2 py-3"
                    >
                      <span className="min-w-0 break-words text-sm text-gray-800">
                        {interest.name}
                      </span>
                      <span className="flex shrink-0 gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingInterestId(interest.id);
                            setEditingInterestName(interest.name);
                          }}
                          className="text-sm font-medium text-[#0068FF]"
                        >
                          Sửa
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingDelete({
                              type: "interest",
                              id: interest.id,
                            })
                          }
                          className="text-sm font-medium text-red-600"
                        >
                          Xóa
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              <section className="mb-5 rounded-2xl bg-white p-4 shadow-sm">
                <h2 className="font-semibold text-gray-900">
                  Cấu hình vòng quay
                </h2>
                <p className="mt-1 text-xs leading-5 text-gray-500">
                  Các ô đang khả dụng có xác suất như nhau, tối đa 12 ô và cần
                  giữ ít nhất 2 ô. Ô hết quà sẽ không được chọn khi quay.
                </p>
                <form onSubmit={saveWheelSettings} className="mt-3 flex items-end gap-2 rounded-xl bg-blue-50 p-3">
                  <label className="flex-1 text-xs font-medium text-gray-700">
                    Số lượt quay cho mỗi người
                    <div className="mt-1 flex items-center overflow-hidden rounded-xl border border-blue-100 bg-white">
                      <button
                        type="button"
                        aria-label="Giảm số lượt quay"
                        onClick={() =>
                          setWheelSpinLimit((value) => Math.max(1, value - 1))
                        }
                        className="h-10 w-10 shrink-0 text-lg font-bold text-[#0068FF]"
                      >
                        −
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        step={1}
                        value={wheelSpinLimit}
                        onChange={(event) => {
                          const value = Number(event.currentTarget.value);
                          if (Number.isSafeInteger(value) && value >= 1 && value <= 100) {
                            setWheelSpinLimit(value);
                          }
                        }}
                        className="h-10 min-w-0 flex-1 border-x border-blue-100 px-3 text-center text-sm font-semibold text-gray-900 outline-none"
                      />
                      <button
                        type="button"
                        aria-label="Tăng số lượt quay"
                        onClick={() =>
                          setWheelSpinLimit((value) => Math.min(100, value + 1))
                        }
                        className="h-10 w-10 shrink-0 text-lg font-bold text-[#0068FF]"
                      >
                        +
                      </button>
                    </div>
                  </label>
                  <button
                    type="submit"
                    disabled={savingWheelSettings}
                    className="h-10 rounded-xl bg-[#0068FF] px-3 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    Lưu
                  </button>
                </form>
                <form
                  onSubmit={saveWheelSlot}
                  className="mt-3 space-y-2 rounded-xl border border-gray-100 bg-gray-50 p-3"
                >
                  <input
                    value={
                      editingWheelId === null
                        ? newWheelLabel
                        : editingWheelLabel
                    }
                    onChange={(event) =>
                      editingWheelId === null
                        ? setNewWheelLabel(event.target.value)
                        : setEditingWheelLabel(event.target.value)
                    }
                    maxLength={80}
                    placeholder="Tên ô / phần thưởng"
                    className="h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm outline-none focus:border-[#0068FF]"
                    required
                  />
                  <label className="block text-[11px] font-medium text-gray-600">
                    Số lượng còn lại
                    <span className="ml-1 font-normal text-gray-400">
                      (để trống = không giới hạn)
                    </span>
                    <div className="mt-1 flex items-center overflow-hidden rounded-lg border border-gray-200 bg-white">
                      <button
                        type="button"
                        aria-label="Giảm số lượng"
                        onClick={() => {
                          if (editingWheelId === null) {
                            setNewWheelQuantity((value) =>
                              adjustQuantity(value, -1)
                            );
                          } else {
                            setEditingWheelQuantity((value) =>
                              adjustQuantity(value, -1)
                            );
                          }
                        }}
                        disabled={
                          editingWheelId === null
                            ? !newWheelIsReward
                            : !editingWheelIsReward
                        }
                        className="h-9 w-9 shrink-0 text-lg font-bold text-[#0068FF] disabled:text-gray-300"
                      >
                        −
                      </button>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={Number.MAX_SAFE_INTEGER}
                        step={1}
                        value={
                          editingWheelId === null
                            ? newWheelQuantity
                            : editingWheelQuantity
                        }
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          if (
                            value !== "" &&
                            (!Number.isSafeInteger(Number(value)) ||
                              Number(value) < 0)
                          ) {
                            return;
                          }
                          if (editingWheelId === null) {
                            setNewWheelQuantity(value);
                          } else {
                            setEditingWheelQuantity(value);
                          }
                        }}
                        disabled={
                          editingWheelId === null
                            ? !newWheelIsReward
                            : !editingWheelIsReward
                        }
                        placeholder="Không giới hạn"
                        className="h-9 min-w-0 flex-1 border-x border-gray-200 px-2 text-center text-sm text-gray-900 outline-none disabled:bg-gray-100"
                      />
                      <button
                        type="button"
                        aria-label="Tăng số lượng"
                        onClick={() => {
                          if (editingWheelId === null) {
                            setNewWheelQuantity((value) =>
                              adjustQuantity(value, 1)
                            );
                          } else {
                            setEditingWheelQuantity((value) =>
                              adjustQuantity(value, 1)
                            );
                          }
                        }}
                        disabled={
                          editingWheelId === null
                            ? !newWheelIsReward
                            : !editingWheelIsReward
                        }
                        className="h-9 w-9 shrink-0 text-lg font-bold text-[#0068FF] disabled:text-gray-300"
                      >
                        +
                      </button>
                    </div>
                  </label>
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex min-w-0 items-center gap-2 text-xs text-gray-700">
                      <input
                        type="checkbox"
                        checked={
                          editingWheelId === null
                            ? newWheelIsReward
                            : editingWheelIsReward
                        }
                        onChange={(event) =>
                          editingWheelId === null
                            ? setNewWheelIsReward(event.target.checked)
                            : setEditingWheelIsReward(event.target.checked)
                        }
                        className="h-4 w-4 shrink-0 accent-[#0068FF]"
                      />
                      Ô trúng thưởng
                    </label>
                    <div className="flex shrink-0 gap-2">
                    <button
                      type="submit"
                      disabled={
                        editingWheelId === null && wheelSlots.length >= 12
                      }
                      className="h-9 rounded-lg bg-[#0068FF] px-3 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      {editingWheelId === null ? "Thêm ô" : "Lưu ô"}
                    </button>
                    {editingWheelId !== null && (
                      <button
                        type="button"
                        onClick={() => setEditingWheelId(null)}
                        className="px-1 text-sm text-gray-500"
                      >
                        Hủy sửa
                      </button>
                    )}
                    </div>
                  </div>
                </form>
                <div className="mt-3 divide-y divide-gray-100">
                  {wheelSlots.map((slot, index) => (
                    <div key={slot.id} className="py-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-gray-900">
                            Ô {index + 1}: {slot.label}
                          </p>
                          <p className="mt-1 text-xs text-gray-500">
                            {!slot.isReward
                              ? "Không trúng thưởng"
                              : slot.quantity === null
                              ? "Có thưởng · Không giới hạn số lượng"
                              : slot.quantity === 0
                              ? "Có thưởng · Đã hết quà"
                              : `Có thưởng · Còn ${slot.quantity} phần quà`}
                          </p>
                        </div>
                        <span className="flex shrink-0 gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingWheelId(slot.id);
                              setEditingWheelLabel(slot.label);
                              setEditingWheelIsReward(slot.isReward);
                              setEditingWheelQuantity(
                                slot.quantity === null
                                  ? ""
                                  : String(slot.quantity)
                              );
                            }}
                            className="text-sm font-medium text-[#0068FF]"
                          >
                            Sửa
                          </button>
                          <button
                            type="button"
                            disabled={wheelSlots.length <= 2}
                            onClick={() =>
                              setPendingDelete({ type: "wheel", id: slot.id })
                            }
                            className="text-sm font-medium text-red-600 disabled:text-gray-300"
                          >
                            Xóa
                          </button>
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <section className="mb-5 rounded-2xl bg-white p-4 shadow-sm">
                <h2 className="font-semibold text-gray-900">
                  Cấu hình trò chơi xếp hình
                </h2>
                <p className="mt-2 text-sm leading-6 text-gray-600">
                  Cấp 1: ghép 3 × 3 trong 30 giây. Cấp 2: ghép 3 × 4 trong 45
                  giây và chỉ mở sau khi hoàn thành cấp 1.
                </p>
                <form onSubmit={savePuzzleConfig} className="mt-4 space-y-3">
                  <label className="block text-xs font-medium text-gray-600">
                    Thời gian chờ để chơi lại
                    <select
                      value={puzzleCooldown}
                      onChange={(event) =>
                        setPuzzleCooldown(Number(event.target.value))
                      }
                      className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-3 text-sm text-gray-900 outline-none focus:border-[#0068FF]"
                    >
                      <option value={0}>Không khóa thời gian</option>
                      <option value={300}>5 phút</option>
                      <option value={600}>10 phút</option>
                      <option value={900}>15 phút</option>
                      <option value={1800}>30 phút</option>
                      <option value={3600}>1 giờ</option>
                    </select>
                  </label>
                  <p className="text-xs text-gray-600">
                    Mỗi lượt chơi chọn ngẫu nhiên từ 4 ảnh mẫu và các ảnh đã thêm.
                  </p>
                  <button
                    type="submit"
                    disabled={savingPuzzle || loading}
                    className="w-full rounded-xl bg-[#0068FF] px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {savingPuzzle ? "Đang lưu..." : "Lưu cấu hình xếp hình"}
                  </button>
                </form>

                <div className="mt-4 rounded-xl border border-gray-100 bg-gray-50 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-gray-800">
                        Chọn ảnh từ Google Drive
                      </p>
                      <p className="mt-1 text-xs leading-5 text-gray-500">
                        Tải ảnh lên thư mục Drive đã cấu hình, sau đó chọn ảnh
                        muốn đưa vào Sheet. Hỗ trợ PNG, JPG, WEBP tối đa 5 MB.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={loadingPuzzleDrive || savingPuzzle}
                      onClick={() => void loadPuzzleDriveImages()}
                      className="shrink-0 rounded-lg border border-[#0068FF] px-3 py-2 text-xs font-semibold text-[#0068FF] disabled:opacity-50"
                    >
                      {loadingPuzzleDrive ? "Đang tải..." : "Tải danh sách"}
                    </button>
                  </div>
                  {puzzleDriveImages && (
                    <>
                      {puzzleDriveImages.length > 0 ? (
                        <div className="mt-3 max-h-64 space-y-2 overflow-y-auto">
                          {puzzleDriveImages.map((image) => {
                            const supported = [
                              "image/png",
                              "image/jpeg",
                              "image/webp",
                            ].includes(image.mimeType);
                            const withinSizeLimit = image.sizeBytes <= 5 * 1024 * 1024;
                            const disabled =
                              image.inSheet || !supported || !withinSizeLimit;
                            return (
                              <label
                                key={image.id}
                                className="flex items-center gap-3 rounded-lg bg-white p-3"
                              >
                                <input
                                  type="checkbox"
                                  checked={selectedDriveImageIds.includes(image.id)}
                                  disabled={disabled || savingPuzzle}
                                  onChange={(event) =>
                                    setSelectedDriveImageIds((current) =>
                                      event.target.checked
                                        ? [...current, image.id]
                                        : current.filter((id) => id !== image.id)
                                    )
                                  }
                                  className="h-4 w-4 accent-[#0068FF]"
                                />
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-xs font-medium text-gray-800">
                                    {image.name}
                                  </span>
                                  <span className="mt-1 block text-[10px] text-gray-500">
                                    {(image.sizeBytes / 1024).toFixed(0)} KB
                                    {image.inSheet
                                      ? " · Đã có trong Sheet"
                                      : !supported
                                        ? " · Định dạng không hỗ trợ"
                                        : !withinSizeLimit
                                          ? " · Vượt quá 5 MB"
                                          : ""}
                                  </span>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="mt-3 text-xs text-gray-500">
                          Không tìm thấy ảnh PNG, JPG hoặc WEBP trong thư mục Drive.
                        </p>
                      )}
                      <button
                        type="button"
                        disabled={savingPuzzle || selectedDriveImageIds.length === 0}
                        onClick={() => void importPuzzleDriveImages()}
                        className="mt-3 w-full rounded-lg bg-[#0068FF] px-3 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
                      >
                        {savingPuzzle
                          ? "Đang thêm vào Sheet..."
                          : `Thêm ${selectedDriveImageIds.length || ""} ảnh đã chọn vào Sheet`}
                      </button>
                    </>
                  )}
                </div>

                {puzzleConfig?.images.length ? (
                  <div className="mt-4 grid grid-cols-2 gap-3">
                    {puzzleConfig.images.map((image) => (
                      <div key={image.id} className="overflow-hidden rounded-xl border border-gray-100">
                        <img
                          src={`${getApiBaseUrl()}${image.url}?v=${image.id}`}
                          alt={image.name}
                          className="aspect-[3/4] w-full object-cover"
                        />
                        <div className="p-2">
                          <p className="truncate text-xs font-medium text-gray-800">
                            {image.name}
                          </p>
                          <button
                            type="button"
                            disabled={savingPuzzle}
                            onClick={() => void deletePuzzleImage(image.id)}
                            className="mt-1 text-xs font-medium text-red-600 disabled:text-gray-300"
                          >
                            Xóa ảnh
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-4 text-xs text-gray-500">
                    Chưa có ảnh tùy chỉnh. Trò chơi đang dùng 4 ảnh mẫu có sẵn.
                  </p>
                )}
              </section>

              <button
                type="button"
                onClick={() => navigate(PATHS.WHEEL)}
                className="mb-5 flex w-full items-center justify-between rounded-2xl bg-[#EAF3FF] p-4 text-left"
              >
                <span>
                  <span className="block font-medium text-gray-900">
                    Xem vòng quay
                  </span>
                  <span className="text-xs text-gray-500">
                    Kiểm tra trải nghiệm trò chơi
                  </span>
                </span>
                <span aria-hidden="true" className="text-gray-400">
                  ›
                </span>
              </button>
                </div>
              )}

              {activeTab === "reports" && (
                <div
                  id="admin-panel-students"
                  role="tabpanel"
                  aria-labelledby="admin-tab-reports"
                >
              <section className="mb-5 overflow-hidden rounded-2xl bg-white shadow-sm">
                <div className="border-b border-gray-100 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="font-semibold text-gray-900">
                        Danh sách học sinh
                      </h2>
                      <p className="mt-1 text-sm text-gray-500">
                        {total.toLocaleString("vi-VN")} học sinh
                      </p>
                    </div>
                  </div>
                  <form onSubmit={handleSearch} className="mt-3 flex gap-2">
                    <input
                      type="search"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Tìm tên hoặc số điện thoại"
                      className="min-w-0 flex-1 rounded-xl border border-gray-200 px-3 py-2 text-sm outline-none focus:border-[#0068FF]"
                    />
                    <button
                      type="submit"
                      disabled={loading}
                      className="rounded-xl bg-[#EAF3FF] px-4 text-sm font-semibold text-[#0068FF]"
                    >
                      Tìm
                    </button>
                  </form>
                </div>

                {players.length ? (
                  <div className="divide-y divide-gray-100">
                    {players.map((player) => (
                      <article key={player.id} className="p-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h3 className="truncate font-semibold text-gray-900">
                              {player.name}
                            </h3>
                            <a
                              className="mt-1 block text-sm text-[#0068FF]"
                              href={`tel:${player.phone}`}
                            >
                              {player.phone}
                            </a>
                          </div>
                          <time className="shrink-0 text-right text-xs text-gray-500">
                            Đăng ký
                            <br />
                            {formatDate(player.createdAt)}
                          </time>
                        </div>
                        <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
                          <p className="col-span-2 break-all text-gray-600">
                            Email:{" "}
                            <a
                              className="text-[#0068FF]"
                              href={`mailto:${player.email}`}
                            >
                              {player.email}
                            </a>
                          </p>
                          <p className="col-span-2 text-gray-600">
                            Tỉnh/thành: {player.province || "Chưa cập nhật"}
                          </p>
                          <p className="col-span-2 text-gray-600">
                            Trường: {player.school || "Chưa cập nhật"}
                          </p>
                          <p className="col-span-2 text-gray-600">
                            OA:{" "}
                            {player.isFollowingOa
                              ? "Đã xác minh quan tâm"
                              : "Chưa xác minh"}
                          </p>
                          <p className="text-gray-600">
                            Lượt chơi:{" "}
                            <strong className="text-gray-900">
                              {player.spinCount}
                            </strong>
                          </p>
                          <p className="text-gray-600">
                            Giải thưởng:{" "}
                            <strong className="text-gray-900">
                              {player.rewardCount}
                            </strong>
                          </p>
                          <p className="col-span-2 text-gray-600">
                            Phần thưởng gần nhất:{" "}
                            <strong className="text-gray-900">
                              {player.latestReward || "Chưa trúng"}
                            </strong>
                          </p>
                          <p className="col-span-2 text-xs text-gray-500">
                            Lần chơi gần nhất: {formatDate(player.lastPlayedAt)}
                          </p>
                          <p className="col-span-2 text-xs text-gray-500">
                            Ngành quan tâm:{" "}
                            {player.major || player.interest || "Chưa cập nhật"}
                          </p>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p className="px-4 py-8 text-center text-sm text-gray-500">
                    {loading
                      ? "Đang tải học sinh..."
                      : "Không tìm thấy học sinh."}
                  </p>
                )}
                <div className="flex items-center justify-between border-t border-gray-100 px-4 py-3 text-sm">
                  <button
                    type="button"
                    disabled={page <= 1 || loading}
                    onClick={() => void loadAdminData(token, page - 1, query)}
                    className="font-medium text-[#0068FF] disabled:text-gray-300"
                  >
                    Trang trước
                  </button>
                  <span className="text-gray-500">
                    Trang {page} / {Math.max(1, Math.ceil(total / 10))}
                  </span>
                  <button
                    type="button"
                    disabled={page * 10 >= total || loading}
                    onClick={() => void loadAdminData(token, page + 1, query)}
                    className="font-medium text-[#0068FF] disabled:text-gray-300"
                  >
                    Trang sau
                  </button>
                </div>
              </section>
                </div>
              )}

              <p className="mt-4 px-2 text-center text-xs leading-5 text-gray-500">
                Chỉ chia sẻ mã quản trị với người được phép xem dữ liệu tuyển
                sinh. Dùng HTTPS khi triển khai công khai.
              </p>
            </>
          )}
            </main>
          </>
        )}
        {pendingDelete && (
          <div
            className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 px-4 py-[calc(16px+env(safe-area-inset-bottom,0px))]"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setPendingDelete(null);
            }}
          >
            <section
              role="alertdialog"
              aria-modal="true"
              aria-label="Xác nhận xóa"
              className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl"
            >
              <h2 className="text-center text-lg font-bold text-gray-900">
                Xác nhận xóa?
              </h2>
              <p className="mt-2 text-center text-sm leading-6 text-gray-500">
                {pendingDelete.type === "interest"
                  ? "Ngành quan tâm này sẽ bị xóa khỏi danh mục. Dữ liệu ngành đã lưu ở hồ sơ học sinh sẽ được giữ nguyên."
                  : "Ô này sẽ bị xóa khỏi cấu hình vòng quay."}
              </p>
              <div className="mt-5 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setPendingDelete(null)}
                  className="h-11 rounded-xl border border-gray-200 bg-white font-semibold text-gray-700"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={() => void confirmDelete()}
                  className="h-11 rounded-xl bg-red-500 font-semibold text-white"
                >
                  Xác nhận xóa
                </button>
              </div>
            </section>
          </div>
        )}
        {error && (
          <div
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/40 px-4 py-[calc(16px+env(safe-area-inset-bottom,0px))]"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setError("");
            }}
          >
            <section
              role="alertdialog"
              aria-modal="true"
              aria-label="Thông báo lỗi"
              className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl"
            >
              <h2 className="text-center text-lg font-bold text-red-600">
                {error.startsWith("Sai mật khẩu")
                  ? "Đăng nhập thất bại"
                  : "Không thể hoàn tất"}
              </h2>
              <p role="alert" className="mt-2 text-center text-sm leading-6 text-gray-600">
                {error}
              </p>
              <button
                type="button"
                onClick={() => setError("")}
                className="mt-5 h-11 w-full rounded-xl bg-[#0068FF] font-semibold text-white"
              >
                Đóng
              </button>
            </section>
          </div>
        )}
      </div>
    </Page>
  );
}
