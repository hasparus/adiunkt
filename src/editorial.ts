export const editorial = `
.elb-portal {
  --elb-ease-out: cubic-bezier(0.16, 1, 0.3, 1);
}
.elb-trigger {
  font: inherit;
  color: inherit;
  appearance: none;
  cursor: pointer;
}
.elb-trigger:focus {
  outline: none;
}
.elb-trigger:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 2px;
}
.elb-backdrop {
  position: fixed;
  inset: 0;
  opacity: 0;
  background-color: #0a0a0a;
  transition: opacity var(--lightbox-pull-snap-duration, var(--lightbox-vt-duration, 360ms))
    var(--lightbox-pull-snap-easing, var(--elb-ease-out));
}
@starting-style {
  .elb-backdrop[data-open] {
    opacity: 0;
  }
}
.elb-backdrop[data-open] {
  opacity: calc(1 - var(--lightbox-pull-progress, 0) * 0.6);
}
.elb-backdrop[data-pulling] {
  transition: none;
}
.elb-content {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  overscroll-behavior: contain;
  outline: none;
  opacity: 0;
  color: #fafafa;
  transition: opacity var(--lightbox-vt-duration, 360ms) var(--elb-ease-out);
  --elb-inset-top: calc(3.5rem + env(safe-area-inset-top, 0px));
  --elb-inset-bottom: calc(6rem + env(safe-area-inset-bottom, 0px));
  --elb-inset-inline: 1rem;
}
@media (min-width: 768px) {
  .elb-content {
    --elb-inset-top: calc(4rem + env(safe-area-inset-top, 0px));
    --elb-inset-bottom: calc(6.5rem + env(safe-area-inset-bottom, 0px));
    --elb-inset-inline: 5rem;
  }
}
.elb-content[data-open] {
  opacity: 1;
}
@starting-style {
  .elb-content[data-open] {
    opacity: 0;
  }
}
.elb-slides {
  flex: 1;
  min-height: 0;
  gap: 1rem;
  scrollbar-width: none;
}
.elb-slides::-webkit-scrollbar {
  display: none;
}
.elb-slide {
  flex: 0 0 100%;
  min-width: 100%;
  height: 100%;
  box-sizing: border-box;
  padding: var(--elb-inset-top) var(--elb-inset-inline) var(--elb-inset-bottom);
}
.elb-item {
  container-type: size;
  display: flex;
  align-items: center;
  justify-content: center;
}
.elb-media img {
  user-select: none;
  -webkit-user-select: none;
}
.elb-chrome-gesture-hide {
  opacity: 1;
  visibility: visible;
  transition:
    opacity 200ms,
    visibility 0s linear 0s;
}
@starting-style {
  .elb-chrome-gesture-hide {
    opacity: 0;
  }
}
.elb-content:is([data-pulling], [data-pull-dismissing]) .elb-chrome-gesture-hide {
  opacity: 0;
  visibility: hidden;
  transition:
    opacity 200ms,
    visibility 0s linear 200ms;
}
.elb-content[data-pull-dismissing] .elb-chrome-gesture-hide {
  transition: none;
}
.elb-top {
  position: absolute;
  inset-inline: 0;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: calc(0.875rem + env(safe-area-inset-top, 0px)) 1rem 0;
}
.elb-counter {
  direction: ltr;
  unicode-bidi: isolate;
}
.elb-counter {
  font-size: 0.8125rem;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
  color: rgb(255 255 255 / 0.55);
}
.elb-bottom {
  pointer-events: none;
  position: absolute;
  inset-inline: 0;
  bottom: 0;
  z-index: 1;
  display: flex;
  justify-content: center;
  padding-inline: 1.25rem;
  padding-bottom: calc(1.5rem + env(safe-area-inset-bottom, 0px));
}
.elb-caption {
  pointer-events: auto;
  -webkit-user-select: text;
  user-select: text;
  display: flex;
  max-width: 42rem;
  flex-direction: column;
  gap: 0.375rem;
  text-align: center;
}
.elb-caption-text {
  font-size: 0.9375rem;
  line-height: 1.5;
  color: rgb(255 255 255 / 0.92);
}

.elb-control {
  display: inline-flex;
  height: 2.5rem;
  width: 2.5rem;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: 9999px;
  border: 0;
  background-color: transparent;
  color: rgb(255 255 255 / 0.8);
  transition:
    background-color 150ms ease-out,
    color 150ms ease-out,
    opacity 150ms ease-out,
    transform 150ms ease-out;
  cursor: pointer;
}
.elb-control:hover {
  background-color: rgb(255 255 255 / 0.1);
  color: #fff;
}
.elb-control:active {
  transform: scale(0.96);
}
.elb-control:focus {
  outline: none;
}
.elb-control:focus-visible {
  outline: 2px solid rgb(255 255 255 / 0.6);
  outline-offset: 2px;
}
.elb-control:disabled {
  cursor: not-allowed;
  opacity: 0.25;
}
.elb-control:disabled:active {
  transform: none;
}
.elb-control svg {
  display: block;
  width: 1.25rem;
  height: 1.25rem;
}
.elb-nav {
  position: absolute;
  top: 50%;
  z-index: 1;
  transform: translateY(-50%);
  width: 3rem;
  height: 3rem;
}
.elb-nav:active {
  transform: translateY(-50%) scale(0.96);
}
.elb-nav:disabled:active {
  transform: translateY(-50%);
}
.elb-nav-prev {
  inset-inline-start: 1rem;
}
.elb-nav-next {
  inset-inline-end: 1rem;
}
.elb-nav:dir(rtl) svg {
  transform: scaleX(-1);
}
@media (max-width: 767px) {
  .elb-nav {
    display: none;
  }
}

.elb-portal{position:relative;z-index:5}
.elb-media img{display:block;object-fit:contain}
.elb-caption{width:fit-content;max-height:4.5rem;overflow:auto;overflow-wrap:anywhere}
@media (prefers-reduced-motion:no-preference) {
  :root .gallery .elb-trigger[style*="view-transition-name"] + figcaption,
  :root .elb-content:has(.elb-media[style*="view-transition-name"]) .elb-caption {
    view-transition-name: review-caption !important;
  }
  ::view-transition-group(review-caption) {
    animation-duration: var(--lightbox-vt-duration,360ms);
    animation-timing-function: var(--lightbox-vt-easing,ease-out);
  }
}
@media (prefers-reduced-motion:reduce){.elb-backdrop,.elb-content,.elb-chrome-gesture-hide{transition:none}}`;
