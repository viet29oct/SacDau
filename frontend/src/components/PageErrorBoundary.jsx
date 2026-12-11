import { Component } from 'react';
import Card from './ui/Card';

// Một trang lỗi lúc render (ví dụ dữ liệu thiếu field) thì chỉ trang đó hiện thông báo,
// thanh điều hướng vẫn dùng được, không trắng cả màn hình.
export default class PageErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error(`[${this.props.title}]`, error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="app-stack">
        <Card className="app-head">
          <h1 className="app-title">{this.props.title}</h1>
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
  }
}
