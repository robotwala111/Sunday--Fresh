import { Link, Outlet, useLocation } from 'react-router-dom';
import { useCart } from './components/cart-context';

export function Layout() {
  const { count } = useCart();
  const location = useLocation();

  return (
    <div className="min-h-screen">
      <header className="site-header">
        <nav className="site-nav" aria-label="Main navigation">
          <Link to="/" className="brand">
            <span className="brand-mark" aria-hidden="true">
              ✳
            </span>
            FreshClub
          </Link>
          <div className="nav-links">
            <Link aria-current={location.pathname === '/' ? 'page' : undefined} to="/">
              Shop
            </Link>
            <Link to="/track" aria-current={location.pathname === '/track' ? 'page' : undefined}>
              Track order
            </Link>
            <Link
              className="nav-cart"
              to="/cart"
              aria-label={`Cart, ${count} ${count === 1 ? 'item' : 'items'}`}
            >
              Cart <span className="cart-count">{count}</span>
            </Link>
          </div>
        </nav>
      </header>
      <main className="page-shell">
        <Outlet />
      </main>
      <footer className="site-footer">
        <span>Fresh produce for SJR Parkway Homes.</span>
        <span>Saturday & Sunday doorstep delivery.</span>
      </footer>
    </div>
  );
}
