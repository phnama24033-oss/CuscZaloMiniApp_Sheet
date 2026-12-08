export default function Background() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      <div className="absolute inset-0 bg-gradient-to-br from-[#EAF5FF] via-[#F7FAFF] to-[#F4F0FF]" />
      <div className="absolute -right-20 -top-24 h-72 w-72 rounded-full bg-[#9CCAFF]/30 blur-3xl" />
      <div className="absolute -left-24 top-[38%] h-64 w-64 rounded-full bg-[#C5B7FF]/20 blur-3xl" />
      <div className="absolute bottom-0 left-0 right-0 h-64 bg-gradient-to-t from-[#DDEBFF]/35 to-transparent" />
    </div>
  );
}
