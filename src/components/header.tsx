import partnerLogos from "@/static/partner-logos.png";

export default function Header({ className = "" }: { className?: string }) {
  return (
    <header
      className={`header relative z-10 mx-auto flex w-full max-w-lg items-center px-3 py-2 ${className}`}
    >
      <img
        src={partnerLogos}
        alt="Đại học Cần Thơ, CUSC, Aptech và Arena"
        className="block h-auto w-full rounded-xl bg-white shadow-sm"
      />
    </header>
  );
}
