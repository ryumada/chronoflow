/**
 * @file loader.js
 * @description Material 3 Expressive loading indicator: 7 morphing shapes, one shared animation loop
 * @requires none
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const NUM_POINTS = 48;
const MORPH_DURATION_MS = 650;
const REDUCED_MOTION_STEP_MS = 1200;
const BASE_ROTATION_DEG_PER_MS = 0.08;
const MORPH_ROTATION_DEG = 51.42857; // 360 / 7 per shape transition

function samplePolarShape(radiusFn) {
    const pts = [];
    for (let i = 0; i < NUM_POINTS; i++) {
        const theta = (2 * Math.PI * i) / NUM_POINTS;
        const r = radiusFn(theta);
        pts.push([r * Math.cos(theta), r * Math.sin(theta)]);
    }
    return pts;
}

function sampleRoundedPolygon(sides, radius = 0.94, cornerRoundness = 0.25) {
    const sector = (2 * Math.PI) / sides;
    const apothem = Math.cos(sector / 2);
    return samplePolarShape((theta) => {
        const local = (((theta % sector) + sector) % sector) - sector / 2;
        const polyR = apothem / Math.cos(local);
        return radius * ((1 - cornerRoundness) * polyR + cornerRoundness);
    });
}

function sampleEllipse(rx, ry) {
    const pts = [];
    for (let i = 0; i < NUM_POINTS; i++) {
        const theta = (2 * Math.PI * i) / NUM_POINTS;
        pts.push([rx * Math.cos(theta), ry * Math.sin(theta)]);
    }
    return pts;
}

// Shapes normalized to [-1, 1] space
const M3_SHAPES = [
    samplePolarShape((t) => 0.78 + 0.20 * Math.cos(10 * t)), // Soft Burst
    samplePolarShape((t) => 0.85 + 0.13 * Math.cos(9 * t)),  // Cookie 9
    sampleRoundedPolygon(5, 0.94, 0.30),                     // Pentagon
    sampleEllipse(0.98, 0.60),                               // Pill
    samplePolarShape((t) => 0.76 + 0.22 * Math.cos(8 * t)),  // Sunny
    samplePolarShape((t) => 0.82 + 0.16 * Math.cos(4 * t)),  // Cookie 4
    sampleEllipse(0.92, 0.76)                                // Oval
];

/** Spring-like easing with a subtle overshoot, normalized so f(0) = 0 and f(1) = 1. */
function springEase(t) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    const raw = 1 - Math.exp(-6.5 * t) * (Math.cos(9.5 * t) + 0.22 * Math.sin(9.5 * t));
    const end = 1 - Math.exp(-6.5) * (Math.cos(9.5) + 0.22 * Math.sin(9.5));
    return raw / end;
}

/** Closed loop of points to a smooth cubic Bezier path centered at (50, 50) with radius 42. */
function pointsToSmoothSvgPath(points) {
    const n = points.length;
    const scaled = points.map(([x, y]) => [50 + x * 42, 50 + y * 42]);
    let d = `M ${scaled[0][0].toFixed(2)} ${scaled[0][1].toFixed(2)}`;

    for (let i = 0; i < n; i++) {
        const p0 = scaled[(i - 1 + n) % n];
        const p1 = scaled[i];
        const p2 = scaled[(i + 1) % n];
        const p3 = scaled[(i + 2) % n];

        const c1x = p1[0] + (p2[0] - p0[0]) / 6;
        const c1y = p1[1] + (p2[1] - p0[1]) / 6;
        const c2x = p2[0] - (p3[0] - p1[0]) / 6;
        const c2y = p2[1] - (p3[1] - p1[1]) / 6;

        d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`;
    }
    return d + ' Z';
}

function interpolateShapes(shapeA, shapeB, t) {
    return pointsToSmoothSvgPath(shapeA.map(([x, y], i) => [
        x + (shapeB[i][0] - x) * t,
        y + (shapeB[i][1] - y) * t
    ]));
}

const STATIC_SHAPE_PATHS = M3_SHAPES.map(pointsToSmoothSvgPath);

// All visible indicators tick in one animation frame loop
const activePaths = new Set();
let rafId = null;
let startTime = null;
let lastReducedStep = -1;

const reducedMotionQuery = globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;

function tick(timestamp) {
    // Removed indicators drop out by themselves, so callers only have to replace the content
    for (const pathEl of activePaths) {
        if (!pathEl.isConnected) activePaths.delete(pathEl);
    }
    if (activePaths.size === 0) {
        rafId = null;
        startTime = null;
        lastReducedStep = -1;
        return;
    }

    if (startTime === null) startTime = timestamp;
    const elapsed = timestamp - startTime;

    if (reducedMotionQuery?.matches) {
        const step = Math.floor(elapsed / REDUCED_MOTION_STEP_MS) % M3_SHAPES.length;
        if (step !== lastReducedStep) {
            lastReducedStep = step;
            for (const pathEl of activePaths) {
                pathEl.setAttribute('d', STATIC_SHAPE_PATHS[step]);
                pathEl.removeAttribute('transform');
            }
        }
    } else {
        const totalSteps = elapsed / MORPH_DURATION_MS;
        const stepIdx = Math.floor(totalSteps);
        const eased = springEase(totalSteps - stepIdx);
        const d = interpolateShapes(
            M3_SHAPES[stepIdx % M3_SHAPES.length],
            M3_SHAPES[(stepIdx + 1) % M3_SHAPES.length],
            eased
        );
        const angle = (elapsed * BASE_ROTATION_DEG_PER_MS + (stepIdx + eased) * MORPH_ROTATION_DEG) % 360;

        for (const pathEl of activePaths) {
            pathEl.setAttribute('d', d);
            pathEl.setAttribute('transform', `rotate(${angle.toFixed(2)} 50 50)`);
        }
    }

    rafId = requestAnimationFrame(tick);
}

function animate(pathEl) {
    activePaths.add(pathEl);
    if (rafId === null && typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(tick);
    }
}

/** An indicator element. `label` is what screen readers announce. */
export function createM3Loader({ size = '1.25em', label = 'Loading...' } = {}) {
    const wrapper = document.createElement('span');
    wrapper.className = 'm3-loader';
    wrapper.setAttribute('role', 'progressbar');
    wrapper.setAttribute('aria-label', label);
    wrapper.style.width = size;
    wrapper.style.height = size;

    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('aria-hidden', 'true');

    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('fill', 'currentColor');
    path.setAttribute('d', STATIC_SHAPE_PATHS[0]);

    svg.appendChild(path);
    wrapper.appendChild(svg);
    animate(path);
    return wrapper;
}

/** Replaces the content of `node` with an indicator. Setting its text again removes it. */
export function showLoading(node, label, size) {
    if (!node) return;
    node.textContent = '';
    node.appendChild(createM3Loader({ label, size }));
}
