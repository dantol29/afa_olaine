// «Rādīt» of the admin filter bars (flex items-end rows). Its height is the one of every admin button (globals.css),
// so the button and the fields share one top and bottom edge.
export function FilterSubmitButton() {
  return (
    <button type="submit" className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark">
      Rādīt
    </button>
  );
}
