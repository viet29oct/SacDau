import { Component } from 'react';
import Mascot from './mascot/Mascot';
import Card from './ui/Card';

// Một trang lỗi lúc render (ví dụ dữ liệu thiếu field) thì chỉ trang đó hiện thông báo,
// thanh điều hướng vẫn dùng được, không trắng cả màn hình.
// resetKey đổi (sang trang khác) thì bỏ lỗi cũ; standalone dùng khi nằm ngoài Layout nên tự có khung trang.
export default class PageErrorBoundary extends Component {
  static defaultProps = { title: 'Không tải được dữ liệu' };

  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error(`[${this.props.title}]`, error, info.componentStack);
  }

  componentDidUpdate(prevProps, prevState) {
    // Chỉ xét lỗi đã có từ trước: trang mới vừa mở đã lỗi thì không xoá, tránh vẽ lại rồi lỗi lại
    if (prevState.error && prevProps.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { title, fallback, standalone, children } = this.props;
    if (!this.state.error) return children;
    if (fallback) return fallback;
    const message = (
      <div className="app-stack">
        <Card className="app-head">
          <Mascot pose="oops" className="-ml-4" />
          <h1 className="app-title">{title}</h1>
          <p className="form-error" role="alert">
            Trang này gặp lỗi khi hiển thị dữ liệu. Tải lại trang; nếu vẫn lỗi, báo nhóm kèm thời điểm xảy ra.
          </p>
          <div>
            <button type="button" className="btn" onClick={() => window.location.reload()}>
              Tải lại trang
            </button>
          </div>
        </Card>
      </div>
    );
    if (!standalone) return message;
    return (
      <div className="app">
        <main id="main" className="container app-main">
          {message}
        </main>
      </div>
    );
  }
}
