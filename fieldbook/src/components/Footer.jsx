import { CONTACT_EMAIL } from '../config.js';

export default function Footer() {
  return (
    <footer className="footer">
      <div className="container footer__inner">
        <div>
          <div className="footer__brand">FieldBook</div>
          <div className="footer__copy">© 2026 FieldBook · Фото: Unsplash</div>
        </div>
        <a className="footer__mail" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
      </div>
    </footer>
  );
}
