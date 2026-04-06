// TraceVR — Image Library CRUD UI Module

/**
 * Show a temporary toast notification.
 * @param {string} message - Text to display
 * @param {'info'|'success'|'error'} type - Toast style
 */
export function showToast(message, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast toast--${type}`;
  toast.textContent = message;
  document.body.appendChild(toast);

  // Trigger enter animation on next frame
  requestAnimationFrame(() => toast.classList.add('toast--visible'));

  setTimeout(() => {
    toast.classList.remove('toast--visible');
    toast.addEventListener('transitionend', () => toast.remove());
    // Fallback removal if transitionend doesn't fire
    setTimeout(() => toast.remove(), 500);
  }, 3000);
}

/**
 * Format a file size in bytes to a human-readable string.
 */
function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Format an ISO date string to a short display date.
 */
function formatDate(isoString) {
  const d = new Date(isoString);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * ImageLibrary manages the image grid, upload, and delete UI.
 */
export class ImageLibrary {
  /**
   * @param {HTMLElement} gridElement - Container for the thumbnail grid
   * @param {function} onImageSelected - Callback receiving the full image data object
   */
  constructor(gridElement, onImageSelected) {
    this.gridElement = gridElement;
    this.onImageSelected = onImageSelected;
    this.images = [];
    this.selectedId = null;
  }

  /**
   * Fetch all images from the API and render the grid.
   */
  async loadImages() {
    try {
      const res = await fetch('/api/images');
      if (!res.ok) {
        throw new Error(`Failed to load images (${res.status})`);
      }
      this.images = await res.json();
      this.renderGrid();
    } catch (err) {
      showToast(err.message, 'error');
      console.error('ImageLibrary.loadImages:', err);
    }
  }

  /**
   * Upload a file via the API, then refresh the grid.
   * @param {File} file
   * @returns {Promise<object|null>} The uploaded image data, or null on failure
   */
  async uploadFile(file) {
    const formData = new FormData();
    formData.append('image', file);

    try {
      const res = await fetch('/api/images/upload', {
        method: 'POST',
        body: formData
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Upload failed (${res.status})`);
      }

      const imageData = await res.json();
      showToast(`Uploaded "${imageData.originalName}"`, 'success');
      await this.loadImages();
      return imageData;
    } catch (err) {
      showToast(err.message, 'error');
      console.error('ImageLibrary.uploadFile:', err);
      return null;
    }
  }

  /**
   * Delete an image by ID, then refresh the grid.
   * @param {string} id
   */
  async deleteImage(id) {
    try {
      const res = await fetch(`/api/images/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Delete failed (${res.status})`);
      }

      // If the deleted image was selected, clear selection
      if (this.selectedId === id) {
        this.selectedId = null;
      }

      showToast('Image deleted', 'success');
      await this.loadImages();
    } catch (err) {
      showToast(err.message, 'error');
      console.error('ImageLibrary.deleteImage:', err);
    }
  }

  /**
   * Render the thumbnail grid into this.gridElement.
   */
  renderGrid() {
    this.gridElement.innerHTML = '';

    if (this.images.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'library-empty';
      empty.textContent = 'No images yet. Upload one to get started.';
      this.gridElement.appendChild(empty);
      return;
    }

    for (const img of this.images) {
      const card = document.createElement('div');
      card.className = 'library-card';
      card.dataset.id = img.id;

      if (img.id === this.selectedId) {
        card.classList.add('selected');
      }

      // Thumbnail image
      const thumb = document.createElement('img');
      thumb.className = 'library-card__thumb';
      thumb.src = img.thumbnailUrl;
      thumb.alt = img.originalName;
      thumb.loading = 'lazy';

      // Info section
      const info = document.createElement('div');
      info.className = 'library-card__info';

      const name = document.createElement('span');
      name.className = 'library-card__name';
      name.textContent = img.originalName;
      name.title = img.originalName;

      const meta = document.createElement('span');
      meta.className = 'library-card__meta';
      meta.textContent = `${img.width}x${img.height} — ${formatDate(img.createdAt)}`;

      info.appendChild(name);
      info.appendChild(meta);

      // Delete button
      const deleteBtn = document.createElement('button');
      deleteBtn.className = 'library-card__delete';
      deleteBtn.textContent = '\u00D7'; // multiplication sign (X)
      deleteBtn.title = 'Delete image';
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (confirm(`Delete "${img.originalName}"?`)) {
          this.deleteImage(img.id);
        }
      });

      card.appendChild(thumb);
      card.appendChild(info);
      card.appendChild(deleteBtn);

      // Select on click
      card.addEventListener('click', () => {
        this.selectImage(img.id);
      });

      this.gridElement.appendChild(card);
    }
  }

  /**
   * Mark an image as selected and fire the callback.
   * @param {string} id
   */
  selectImage(id) {
    this.selectedId = id;

    // Update visual highlight
    const cards = this.gridElement.querySelectorAll('.library-card');
    for (const card of cards) {
      card.classList.toggle('selected', card.dataset.id === id);
    }

    const imageData = this.images.find(img => img.id === id);
    if (imageData && this.onImageSelected) {
      this.onImageSelected(imageData);
    }
  }

  /**
   * Clear the current selection.
   */
  clearSelection() {
    this.selectedId = null;
    const cards = this.gridElement.querySelectorAll('.library-card');
    for (const card of cards) {
      card.classList.remove('selected');
    }
  }
}
