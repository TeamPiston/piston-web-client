"use client";

import { t } from "@/shared/i18n";
import { Component, type ReactNode } from "react";
import { clearStlRetryLoader, createStlRetryLoader, type StlModelLoader } from "./stl-model";

interface StlPreviewBoundaryProps {
  url: string;
  canRetry?: boolean;
  /** STL 말고 함께 실패한 자료(GLB)를 다시 받을 수 있게 정리한다. */
  onRetry?: () => void;
  children: (loader?: StlModelLoader) => ReactNode;
}

interface StlPreviewState {
  failed: boolean;
  retryLoader?: StlModelLoader;
}

// Fiber forwards errors from its Canvas renderer to the surrounding React tree.
export class StlPreviewBoundary extends Component<StlPreviewBoundaryProps, StlPreviewState> {
  state: StlPreviewState = { failed: false };

  componentWillUnmount() {
    if (this.state.retryLoader) clearStlRetryLoader(this.state.retryLoader, this.props.url);
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  private retry = () => {
    if (this.state.retryLoader) clearStlRetryLoader(this.state.retryLoader, this.props.url);
    this.props.onRetry?.();
    this.setState({ failed: false, retryLoader: createStlRetryLoader() });
  };

  render() {
    if (!this.state.failed) {
      return this.props.children(this.state.retryLoader);
    }

    return (
      <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-gray-50 px-3 text-center text-gray-800">
        <p role="alert" className="text-sm">{t("3D 미리보기를 불러오지 못했어요.")}</p>
        {this.props.canRetry !== false && (
          <button
            type="button"
            onClick={this.retry}
            className="pointer-events-auto rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-blue-600"
          >{t("다시 시도")}</button>
        )}
      </div>
    );
  }
}
