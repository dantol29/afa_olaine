/** The homepage's large «Anno 2013», above the league table; it stands there whether or not there is a table. */
export function AnnoBanner() {
  return (
    <p className="mb-20 flex items-center justify-center gap-[0.12em] whitespace-nowrap font-heading text-display-42 font-semibold uppercase leading-none tracking-[-0.03em] text-white min-[390px]:text-display-48 sm:text-display-76 lg:text-display-96 xl:mb-28">
      Anno <span className="bg-gradient-to-r from-brand via-white to-brand bg-clip-text text-transparent">2013</span>
    </p>
  );
}
