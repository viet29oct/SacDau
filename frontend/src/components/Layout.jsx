import { Outlet, useLocation } from 'react-router-dom';
import Navbar from './Navbar';
import PageErrorBoundary from './PageErrorBoundary';
import ChatAssistant from './assistant/ChatAssistant';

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
      <ChatAssistant />
    </div>
  );
}
