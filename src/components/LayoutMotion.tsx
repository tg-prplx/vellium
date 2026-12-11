import { Component } from "react";

type Props = {
  layoutKey: string;
  root: () => HTMLElement | null;
  targets: string;
  resize?: string;
};

type Box = { x: number; y: number; width: number };
type Snapshot = Map<HTMLElement, Box>;

export function layoutDelta(from: Box, to: Box, zoom: number, resize: boolean) {
  const scale = resize && to.width > 0 ? from.width / to.width : 1;
  return {
    x: (from.x - to.x + (resize ? (from.width - to.width) / 2 : 0)) / zoom,
    y: (from.y - to.y) / zoom,
    scale
  };
}

// Read the visible positions just before React commits a layout change. This
// includes any in-flight motion, so a reversal starts exactly where it was.
export class LayoutMotion extends Component<Props, {}, Snapshot | null> {
  private running = new Set<Animation>();

  getSnapshotBeforeUpdate(previous: Props) {
    if (previous.layoutKey === this.props.layoutKey) return null;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.cancel();
      return null;
    }
    const root = this.props.root();
    if (!root || !root.getClientRects().length) return null;
    const before: Snapshot = new Map();
    for (const node of root.querySelectorAll<HTMLElement>(this.props.targets)) {
      const box = node.getBoundingClientRect();
      if (box.width) before.set(node, box);
    }
    return before;
  }

  componentDidUpdate(_prev: Props, _state: {}, before: Snapshot | null) {
    if (!before) return;
    this.cancel();
    const root = this.props.root();
    if (!root) return;
    const zoom = Number(getComputedStyle(root).getPropertyValue("--app-ui-scale")) || 1;
    const moves = new Map<HTMLElement, ReturnType<typeof layoutDelta>>();
    for (const [node, from] of before) {
      if (!node.isConnected) continue;
      const to = node.getBoundingClientRect();
      if (!to.width) continue;
      moves.set(node, layoutDelta(from, to, zoom, !!this.props.resize && node.matches(this.props.resize)));
    }

    // Batch reads above. Only animate composited properties, never the chat grid.
    for (const [node, move] of moves) {
      const parent = node.parentElement?.closest<HTMLElement>(this.props.targets);
      const inherited = parent && moves.get(parent);
      const x = move.x - (inherited?.x ?? 0);
      const y = move.y - (inherited?.y ?? 0);
      if (Math.abs(x) < .5 && Math.abs(y) < .5 && Math.abs(move.scale - 1) < .001) continue;
      const animation = node.animate([
        { translate: `${x}px ${y}px`, scale: `${move.scale} 1` },
        { translate: "0px 0px", scale: "1 1" }
      ], { duration: 410, easing: "cubic-bezier(.22, .82, .22, 1)" });
      this.running.add(animation);
      animation.onfinish = animation.oncancel = () => this.running.delete(animation);
    }
  }

  private cancel() {
    for (const animation of this.running) animation.cancel();
    this.running.clear();
  }

  componentWillUnmount() { this.cancel(); }
  render() { return null; }
}
