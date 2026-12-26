export class ApiClient {
  constructor() {
    this.demoRole = 'client';
    this.initData = '';
  }

  setInitData(raw) {
    this.initData = raw || '';
  }

  setDemoRole(role) {
    this.demoRole = role === 'admin' ? 'admin' : 'client';
  }

  authHeaders() {
    const headers = {};
    if (this.initData) {
      headers['x-telegram-init-data'] = this.initData;
    } else {
      headers['x-demo-role'] = this.demoRole;
    }
    return headers;
  }

  receiptUrl(bookingId, cacheBust = '') {
    const params = new URLSearchParams();
    if (this.initData) {
      params.set('initData', this.initData);
    } else {
      params.set('demoRole', this.demoRole);
    }
    if (cacheBust) params.set('v', String(cacheBust));
    return `/api/uploads/receipts/${bookingId}?${params.toString()}`;
  }

  async request(path, options = {}) {
    const headers = {
      ...this.authHeaders(),
      ...(options.headers || {}),
    };
    if (options.json !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(path, {
      method: options.method || 'GET',
      headers,
      body: options.json !== undefined ? JSON.stringify(options.json) : options.body,
    });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: 'invalid_response' };
    }
    if (!res.ok) {
      const err = new Error(data.error || `http_${res.status}`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  bootstrap() {
    return this.request('/api/bootstrap');
  }

  calendar(duration) {
    return this.request(`/api/availability/calendar?duration=${encodeURIComponent(duration)}`);
  }

  availability(date, duration) {
    return this.request(
      `/api/availability?date=${encodeURIComponent(date)}&duration=${encodeURIComponent(duration)}`
    );
  }

  createBooking(payload) {
    return this.request('/api/bookings', { method: 'POST', json: payload });
  }

  myBookings() {
    return this.request('/api/bookings/mine');
  }

  getBooking(id) {
    return this.request(`/api/bookings/${id}`);
  }

  uploadReceipt(bookingId, file) {
    const fd = new FormData();
    fd.append('receipt', file);
    return this.request(`/api/bookings/${bookingId}/receipt`, { method: 'POST', body: fd });
  }

  cancelBooking(bookingId, note = '') {
    return this.request(`/api/bookings/${bookingId}/cancel`, { method: 'POST', json: { note } });
  }

  // Admin
  adminOverview() {
    return this.request('/api/admin/overview');
  }

  adminBookings({ status = 'all', date = '', q = '' } = {}) {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (date) params.set('date', date);
    if (q) params.set('q', q);
    return this.request(`/api/admin/bookings?${params.toString()}`);
  }

  adminSetBookingStatus(id, status, note = '') {
    return this.request(`/api/admin/bookings/${id}/status`, {
      method: 'POST',
      json: { status, note },
    });
  }

  adminBlocks() {
    return this.request('/api/admin/blocks');
  }

  adminAddBlock(payload) {
    return this.request('/api/admin/blocks', { method: 'POST', json: payload });
  }

  adminDeleteBlock(id) {
    return this.request(`/api/admin/blocks/${id}`, { method: 'DELETE' });
  }

  adminServices() {
    return this.request('/api/admin/services');
  }

  adminCreateService(payload) {
    return this.request('/api/admin/services', { method: 'POST', json: payload });
  }

  adminUpdateService(id, payload) {
    return this.request(`/api/admin/services/${id}`, { method: 'PUT', json: payload });
  }

  adminDeleteService(id) {
    return this.request(`/api/admin/services/${id}`, { method: 'DELETE' });
  }

  adminUpdateSettings(payload) {
    return this.request('/api/admin/settings', { method: 'PUT', json: payload });
  }

  adminUploadQr(file) {
    const fd = new FormData();
    fd.append('qr', file);
    return this.request('/api/admin/settings/qr', { method: 'POST', body: fd });
  }

  adminDeleteQr() {
    return this.request('/api/admin/settings/qr', { method: 'DELETE' });
  }
}
