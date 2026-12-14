"""Camera calibration and epipolar geometry analyses.

Run with ``calibration``, ``epipolar`` (interactive GUI), or
``epipolar-headless`` (exercise the supplied image pair).
"""

import argparse
import tkinter as tk
from pathlib import Path
from tkinter import filedialog, ttk

import cv2
import matplotlib.pyplot as plt
import numpy as np
from PIL import Image, ImageTk

PROJECT_ROOT = Path(__file__).resolve().parent.parent

def load_correspondences(points_2d_path="2D.txt", points_3d_path="3D.txt"):
    """Load paired image/world coordinates from the original text-file format."""
    points_2d = np.loadtxt(points_2d_path, skiprows=1)
    with open(points_3d_path, encoding="utf-8") as source:
        count = int(source.readline())
        points_3d = np.asarray(
            [[float(value) for value in source.readline().split()] for _ in range(count)]
        )
    if points_2d.ndim == 1:
        points_2d = points_2d.reshape(1, -1)
    if points_2d.shape != (len(points_3d), 2) or points_3d.shape[1] != 3:
        raise ValueError("Expected matching N×2 image points and N×3 world points.")
    return points_2d, points_3d


def calibrate_camera(points_2d, points_3d):
    """Estimate a 3×4 projective camera matrix with the DLT/SVD method."""
    if len(points_2d) != len(points_3d) or len(points_2d) < 6:
        raise ValueError("At least six paired 2D/3D points are required.")
    rows = []
    for (u, v), (x, y, z) in zip(points_2d, points_3d):
        rows.extend(([x, y, z, 1, 0, 0, 0, 0, -u*x, -u*y, -u*z, -u],
                     [0, 0, 0, 0, x, y, z, 1, -v*x, -v*y, -v*z, -v]))
    _, _, vh = np.linalg.svd(np.asarray(rows))
    solution = vh[-1]
    if np.isclose(solution[-1], 0):
        raise ValueError("Degenerate correspondences: camera matrix cannot be normalized.")
    return (solution / solution[-1]).reshape(3, 4)


def evaluate_points(matrix, points_2d, points_3d):
    """Project world points and return projections plus mean Euclidean error."""
    homogeneous = np.column_stack((points_3d, np.ones(len(points_3d))))
    projected = (matrix @ homogeneous.T).T
    if np.any(np.isclose(projected[:, 2], 0)):
        raise ValueError("Camera matrix projects one or more points to infinity.")
    projected = projected[:, :2] / projected[:, 2, None]
    error = np.linalg.norm(projected - points_2d, axis=1).mean()
    return projected, float(error)


def run_calibration(points_2d_path=PROJECT_ROOT / "data/2D.txt", points_3d_path=PROJECT_ROOT / "data/3D.txt"):
    """Run the original calibration analysis and show its plots."""
    points_2d, points_3d = load_correspondences(points_2d_path, points_3d_path)
    matrix = calibrate_camera(points_2d, points_3d)
    projected, error = evaluate_points(matrix, points_2d, points_3d)
    print("Camera matrix:\n", matrix)
    print(f"Mean reprojection error: {error}")
    plt.scatter(points_2d[:, 0], points_2d[:, 1], label="Actual")
    plt.scatter(projected[:, 0], projected[:, 1], marker="+", label="Projected")
    plt.legend()
    plt.show()
    figure = plt.figure(figsize=(6, 6))
    axes = figure.add_subplot(111, projection="3d")
    axes.scatter(points_3d[:, 0], points_3d[:, 1], points_3d[:, 2])
    plt.show()
    return matrix, error

def estimate_fundamental(points_1, points_2):
    """Estimate the fundamental matrix from corresponding image points."""
    if len(points_1) < 8 or len(points_1) != len(points_2):
        raise ValueError("At least eight paired image points are required.")
    matrix, mask = cv2.findFundamentalMat(
        np.asarray(points_1, dtype=np.float32),
        np.asarray(points_2, dtype=np.float32),
        cv2.FM_LMEDS,
    )
    if matrix is None or matrix.shape != (3, 3):
        raise ValueError("Could not estimate a valid fundamental matrix.")
    return matrix, mask


def epipolar_line(matrix, point):
    """Return the epipolar line in image 2 for an (x, y) point in image 1."""
    return np.asarray(matrix) @ np.array([point[0], point[1], 1.0])


def line_segment(line, width, height):
    """Intersect ax+by+c=0 with the image rectangle."""
    a, b, c = line
    points = []
    if not np.isclose(b, 0):
        for x in (0, width - 1):
            y = -(a*x + c) / b
            if 0 <= y < height:
                points.append((int(x), int(round(y))))
    if not np.isclose(a, 0):
        for y in (0, height - 1):
            x = -(b*y + c) / a
            if 0 <= x < width:
                points.append((int(round(x)), int(y)))
    unique = list(dict.fromkeys(points))
    if len(unique) < 2:
        raise ValueError("Epipolar line does not intersect the image.")
    return unique[:2]


def line_points(start, end):
    """Yield integer pixels along a segment using Bresenham's algorithm."""
    x0, y0 = start
    x1, y1 = end
    dx, sx = abs(x1 - x0), 1 if x0 < x1 else -1
    dy, sy = -abs(y1 - y0), 1 if y0 < y1 else -1
    error = dx + dy
    while True:
        yield x0, y0
        if (x0, y0) == (x1, y1):
            break
        twice = 2 * error
        if twice >= dy:
            error += dy
            x0 += sx
        if twice <= dx:
            error += dx
            y0 += sy


def zncc(image_1, image_2, point_1, point_2, radius=5):
    """Zero-mean normalized cross correlation of two grayscale patches."""
    x1, y1 = map(int, point_1)
    x2, y2 = map(int, point_2)
    h, w = image_1.shape
    if (x1-radius < 0 or y1-radius < 0 or x1+radius >= w or y1+radius >= h
            or x2-radius < 0 or y2-radius < 0
            or x2+radius >= image_2.shape[1] or y2+radius >= image_2.shape[0]):
        return -1.0
    patch_1 = image_1[y1-radius:y1+radius+1, x1-radius:x1+radius+1].astype(float)
    patch_2 = image_2[y2-radius:y2+radius+1, x2-radius:x2+radius+1].astype(float)
    patch_1 -= patch_1.mean()
    patch_2 -= patch_2.mean()
    denominator = np.linalg.norm(patch_1) * np.linalg.norm(patch_2)
    return float(np.sum(patch_1 * patch_2) / denominator) if denominator else -1.0


def match_epipolar_point(image_1, image_2, matrix, point, radius=5):
    """Return the best-ZNCC pixel in image 2 along the corresponding epipolar line."""
    gray_1 = cv2.cvtColor(image_1, cv2.COLOR_BGR2GRAY) if image_1.ndim == 3 else image_1
    gray_2 = cv2.cvtColor(image_2, cv2.COLOR_BGR2GRAY) if image_2.ndim == 3 else image_2
    start, end = line_segment(epipolar_line(matrix, point), gray_2.shape[1], gray_2.shape[0])
    candidates = list(line_points(start, end))
    candidates = [p for p in candidates if zncc(gray_1, gray_2, point, p, radius) >= 0]
    if not candidates:
        raise ValueError("No valid image patches along the epipolar line.")
    scores = [zncc(gray_1, gray_2, point, candidate, radius) for candidate in candidates]
    return candidates[int(np.argmax(scores))], float(max(scores)), (start, end)


def launch():
    root = tk.Tk()
    root.title("Epipolar geometry and pixel matching")
    points = [[], []]
    images = [None, None]
    matrix = [None]
    canvases = []
    photo_refs = []

    def load_images():
        paths = [filedialog.askopenfilename(filetypes=(("Images", "*.jpg *.jpeg *.png *.gif"),))]
        paths.append(filedialog.askopenfilename(filetypes=(("Images", "*.jpg *.jpeg *.png *.gif"),)))
        if not all(paths):
            return
        images[:] = [
            cv2.cvtColor(np.asarray(Image.open(path).convert("RGB")), cv2.COLOR_RGB2BGR)
            for path in paths
        ]
        points[0].clear()
        points[1].clear()
        matrix[0] = None
        photo_refs.clear()
        for canvas, image in zip(canvases, images):
            preview = cv2.cvtColor(cv2.resize(image, (320, 240)), cv2.COLOR_BGR2RGB)
            photo = ImageTk.PhotoImage(Image.fromarray(preview))
            photo_refs.append(photo)
            canvas.delete("all")
            canvas.create_image(0, 0, image=photo, anchor="nw")

    def select(index):
        def handler(event):
            if images[index] is None:
                return
            x = round(event.x * images[index].shape[1] / 320)
            y = round(event.y * images[index].shape[0] / 240)
            points[index].append((x, y))
            canvases[index].create_oval(event.x-3, event.y-3, event.x+3, event.y+3, fill="red")
            if matrix[0] is None and len(points[0]) >= 8 and len(points[1]) >= 8:
                matrix[0], _ = estimate_fundamental(points[0], points[1])
                status.set("Fundamental matrix estimated; click the left image to match.")
            elif index == 0 and matrix[0] is not None:
                match, score, segment = match_epipolar_point(
                    images[0], images[1], matrix[0], (x, y)
                )
                p1 = (round(segment[0][0] * 320 / images[1].shape[1]),
                      round(segment[0][1] * 240 / images[1].shape[0]))
                p2 = (round(segment[1][0] * 320 / images[1].shape[1]),
                      round(segment[1][1] * 240 / images[1].shape[0]))
                canvases[1].create_line(*p1, *p2, fill="blue", width=2)
                mx = round(match[0] * 320 / images[1].shape[1])
                my = round(match[1] * 240 / images[1].shape[0])
                canvases[1].create_oval(mx-4, my-4, mx+4, my+4, fill="yellow")
                status.set(f"Best patch match ZNCC: {score:.3f}")
        return handler

    ttk.Button(root, text="Choose image pair", command=load_images).grid(row=0, column=0, columnspan=2)
    for i in range(2):
        canvas = tk.Canvas(root, width=320, height=240)
        canvas.grid(row=1, column=i)
        canvas.bind("<Button-1>", select(i))
        canvases.append(canvas)
    status = tk.StringVar(value="Load images, then select at least eight corresponding points.")
    ttk.Label(root, textvariable=status).grid(row=2, column=0, columnspan=2)
    root.mainloop()


def run_epipolar_headless():
    """Decode supplied GIFs and exercise feature-based epipolar matching."""
    image_paths = (PROJECT_ROOT / "assets/LeftView.gif", PROJECT_ROOT / "assets/RightView.gif")
    images = [
        cv2.cvtColor(np.asarray(Image.open(path).convert("RGB")), cv2.COLOR_RGB2BGR)
        for path in image_paths
    ]
    gray = [cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) for image in images]
    detector = cv2.ORB_create(nfeatures=2000)
    keypoints_1, descriptors_1 = detector.detectAndCompute(gray[0], None)
    keypoints_2, descriptors_2 = detector.detectAndCompute(gray[1], None)
    if descriptors_1 is None or descriptors_2 is None:
        raise ValueError("No features found in the supplied image pair.")
    matches = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=True).match(descriptors_1, descriptors_2)
    matches = sorted(matches, key=lambda match: match.distance)[:100]
    points_1 = [keypoints_1[match.queryIdx].pt for match in matches]
    points_2 = [keypoints_2[match.trainIdx].pt for match in matches]
    matrix, _ = estimate_fundamental(points_1, points_2)
    point = tuple(map(int, points_1[0]))
    match, score, _ = match_epipolar_point(images[0], images[1], matrix, point)
    print(f"Decoded {image_paths[0].name} and {image_paths[1].name}: {images[0].shape}")
    print(f"Feature correspondences: {len(matches)}; best epipolar match: {match}, ZNCC={score:.3f}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("analysis", choices=("calibration", "epipolar", "epipolar-headless"))
    analysis = parser.parse_args().analysis
    if analysis == "calibration":
        run_calibration()
    elif analysis == "epipolar":
        launch()
    else:
        run_epipolar_headless()


if __name__ == "__main__":
    main()
