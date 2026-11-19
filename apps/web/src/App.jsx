import { Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import { LoginPage } from './pages/Login.jsx';
import { TrackPage } from './pages/Track.jsx';
import { DashboardPage } from './pages/Dashboard.jsx';
import { ShopPage } from './pages/Shop.jsx';
import { OrdersPage } from './pages/Orders.jsx';
import { OrderDetailPage } from './pages/OrderDetail.jsx';
import { ProductsPage } from './pages/Products.jsx';
import { NotificationsPage } from './pages/Notifications.jsx';
import { SystemPage } from './pages/System.jsx';

export function Logo() {
  return (
    <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#2457D6" />
      <path d="M7 21h18" stroke="#fff" strokeWidth="3.6" strokeLinecap="round" />
      <circle cx="9" cy="21" r="3" fill="#1A2232" stroke="#fff" strokeWidth="2" />
      <circle cx="23" cy="21" r="3" fill="#F2A900" />
      <path
        d="M9 11h9l4 4"
        stroke="#fff"
        strokeWidth="2.4"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Shell({ children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user.role === 'ADMIN';
  const sells = user.role === 'MERCHANT' || isAdmin;
  const buys = user.role === 'CUSTOMER' || isAdmin;

  return (
    <div className="shell">
      <aside className="sidebar">
        <NavLink to="/" className="brand">
          <Logo /> ShipStream
        </NavLink>
        <nav className="nav" aria-label="Main">
          <NavLink to="/" end>
            Overview
          </NavLink>
          {buys && <NavLink to="/shop">Shop</NavLink>}
          <NavLink to="/orders">Orders</NavLink>
          {sells && <NavLink to="/products">Products &amp; stock</NavLink>}
          <NavLink to="/notifications">Notifications</NavLink>
          <NavLink to="/track">Track a parcel</NavLink>
          {isAdmin && (
            <>
              <div className="nav-group">Operations</div>
              <NavLink to="/system">Queues &amp; outbox</NavLink>
            </>
          )}
        </nav>
        <div className="sidebar-foot">
          <strong>{user.name}</strong>
          <span>{user.email}</span>
          <div className="row" style={{ marginTop: 8, justifyContent: 'space-between' }}>
            <span className="role">{user.role.toLowerCase()}</span>
            <button
              className="btn ghost small"
              style={{ color: '#c9d1e0', borderColor: '#34405c' }}
              onClick={async () => {
                await logout();
                navigate('/login');
              }}
            >
              Sign out
            </button>
          </div>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}

function Private({ children, roles }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return <Shell>{children}</Shell>;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/track" element={<TrackPage />} />
      <Route path="/track/:trackingNumber" element={<TrackPage />} />
      <Route
        path="/"
        element={
          <Private>
            <DashboardPage />
          </Private>
        }
      />
      <Route
        path="/shop"
        element={
          <Private roles={['CUSTOMER', 'ADMIN']}>
            <ShopPage />
          </Private>
        }
      />
      <Route
        path="/orders"
        element={
          <Private>
            <OrdersPage />
          </Private>
        }
      />
      <Route
        path="/orders/:id"
        element={
          <Private>
            <OrderDetailPage />
          </Private>
        }
      />
      <Route
        path="/products"
        element={
          <Private roles={['MERCHANT', 'ADMIN']}>
            <ProductsPage />
          </Private>
        }
      />
      <Route
        path="/notifications"
        element={
          <Private>
            <NotificationsPage />
          </Private>
        }
      />
      <Route
        path="/system"
        element={
          <Private roles={['ADMIN']}>
            <SystemPage />
          </Private>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
