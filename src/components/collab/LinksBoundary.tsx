import { Component, type ReactNode } from "react";
import { CollabSheet } from "./CollabSheet";
import { BTN_SECONDARY } from "./ui";

/**
 * Keeps a failure inside the post-links panel from taking down the whole
 * Collabs page: the creator gets a closable message instead. The panel itself
 * (LinksWorkspace) is unchanged.
 */
export class LinksBoundary extends Component<
  { onClose: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("Post links panel failed", error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <CollabSheet
        open
        onOpenChange={(o) => !o && this.props.onClose()}
        title="Post links"
        description="We couldn't show your post links here. Links you already sent are not affected."
        footer={
          <button type="button" onClick={this.props.onClose} className={BTN_SECONDARY}>
            Close
          </button>
        }
      >
        <span />
      </CollabSheet>
    );
  }
}
