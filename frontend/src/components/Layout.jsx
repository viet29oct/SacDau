import { Outlet, useLocation } from 'react-router-dom';
import Navbar from './Navbar';
import PageErrorBoundary from './PageErrorBoundary';

export default function Layout() {
  const { pathname } = useLocation();

  return (
    <div className="app">
      <Navbar />
      <main id="main" className="container app-main">
        <PageErrorBoundary resetKey={pathname}>
          <Outlet />
        </PageErrorBoundary>
      </main>
    </div>
  );
}
