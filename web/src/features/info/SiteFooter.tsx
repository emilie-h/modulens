export function SiteFooter() {
  return (
    <footer className="border-t border-edge px-5 py-8 text-center text-sm">
      <h2 className="font-semibold">Policies</h2>
      <ul className="mt-3 space-y-2">
        <li>
          <a className="text-link" href="#privacy">
            Privacy Policy
          </a>
        </li>
        <li>
          <a className="text-link" href="#terms">
            Terms of Use
          </a>
        </li>
      </ul>
    </footer>
  )
}
