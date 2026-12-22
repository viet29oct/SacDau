const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const { createAdmin, registerUser, resetDb } = require('./helpers');

beforeEach(resetDb);
afterAll(() => pool.end());

const createStation = (token, overrides = {}) =>
  request(app)
    .post('/stations')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'Trạm Cầu Giấy', code: 'ST01', lat: 21.0368, lng: 105.7829, portsCount: 2, ...overrides });

describe('POST /stations (chỉ admin, mô hình mới)', () => {
  it('driver/owner -> 403 FORBIDDEN', async () => {
    const driver = await registerUser();
    const owner = await registerUser({ email: 'o@example.com', role: 'owner' });
    for (const { accessToken } of [driver, owner]) {
      const res = await createStation(accessToken);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('admin tạo được trạm kèm đúng số cổng (portsCount)', async () => {
    const admin = await createAdmin();
    const res = await createStation(admin.accessToken);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      name: 'Trạm Cầu Giấy',
      ownerId: null,
      location: { lat: 21.0368, lng: 105.7829 },
    });
    expect(res.body.data.ports).toHaveLength(2);
    expect(res.body.data.ports.map((p) => p.portNumber)).toEqual([1, 2]);
    expect(res.body.data.ports.every((p) => p.status === 'idle')).toBe(true);
  });

  it('trùng code -> 409 STATION_CODE_ALREADY_EXISTS', async () => {
    const admin = await createAdmin();
    await createStation(admin.accessToken);
    const res = await createStation(admin.accessToken, { name: 'Trạm khác' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('STATION_CODE_ALREADY_EXISTS');
  });

  it('mã trạm chỉ nhận chữ in hoa, số, gạch dưới (mã nằm trong QR cổng và là username MQTT)', async () => {
    const admin = await createAdmin();
    for (const code of ['QA-02', 'QA 04', 'QA/05', 'QA+06', 'qa03']) {
      const res = await createStation(admin.accessToken, { code });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    const res = await createStation(admin.accessToken, { code: 'ST02' });
    expect(res.status).toBe(201);
  });

  it('body JSON quá lớn -> 413, không phải 500', async () => {
    const admin = await createAdmin();
    const res = await createStation(admin.accessToken, { name: 'x'.repeat(200 * 1024) });
    expect(res.status).toBe(413);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('GET /stations (public)', () => {
  it('không cần token vẫn xem được, kèm ports', async () => {
    const admin = await createAdmin();
    await createStation(admin.accessToken);

    const res = await request(app).get('/stations');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].ports).toHaveLength(2);
  });

  it('?near=lat,lng&radiusKm= lọc đúng trạm trong bán kính, loại trạm ngoài bán kính', async () => {
    const admin = await createAdmin();
    await createStation(admin.accessToken); // Cầu Giấy, 21.0368,105.7829
    await createStation(admin.accessToken, {
      name: 'Trạm xa',
      code: 'ST02',
      lat: 10.7769,
      lng: 106.7009, // TP.HCM, rất xa Hà Nội
    });

    const res = await request(app).get('/stations').query({ near: '21.0368,105.7829', radiusKm: 5 });
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].name).toBe('Trạm Cầu Giấy');
  });

  it('near sai định dạng -> 400', async () => {
    const res = await request(app).get('/stations').query({ near: 'không-hợp-lệ' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('GET /stations/:id không tồn tại -> 404 STATION_NOT_FOUND', async () => {
    const res = await request(app).get('/stations/9999');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('STATION_NOT_FOUND');
  });
});

describe('PATCH /stations/:id và assign-owner (dữ liệu gốc chỉ admin sửa)', () => {
  it('admin sửa được tên/toạ độ; owner kể cả được phân công -> 403', async () => {
    const admin = await createAdmin();
    const created = await createStation(admin.accessToken);
    const stationId = created.body.data.id;
    const owner = await registerUser({ email: 'o@example.com', role: 'owner' });
    await request(app)
      .patch(`/stations/${stationId}/assign-owner`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ ownerId: owner.user.id });

    const byOwner = await request(app)
      .patch(`/stations/${stationId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ lat: 10.1 });
    expect(byOwner.status).toBe(403);

    const byAdmin = await request(app)
      .patch(`/stations/${stationId}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ name: 'Trạm đã đổi tên' });
    expect(byAdmin.status).toBe(200);
    expect(byAdmin.body.data).toMatchObject({ name: 'Trạm đã đổi tên', location: { lat: 21.0368, lng: 105.7829 } });
  });

  it('admin phân công owner -> /stations/managed của owner đó có trạm, owner khác không thấy', async () => {
    const admin = await createAdmin();
    const created = await createStation(admin.accessToken);
    const stationId = created.body.data.id;
    const owner = await registerUser({ email: 'o@example.com', role: 'owner' });
    const otherOwner = await registerUser({ email: 'o2@example.com', role: 'owner' });

    const assign = await request(app)
      .patch(`/stations/${stationId}/assign-owner`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ ownerId: owner.user.id });
    expect(assign.status).toBe(200);
    expect(assign.body.data.ownerId).toBe(owner.user.id);

    const mine = await request(app).get('/stations/managed').set('Authorization', `Bearer ${owner.accessToken}`);
    expect(mine.body.data.map((s) => s.id)).toEqual([stationId]);
    const others = await request(app)
      .get('/stations/managed')
      .set('Authorization', `Bearer ${otherOwner.accessToken}`);
    expect(others.body.data).toEqual([]);
  });

  it('không phân công được owner đang bị khoá', async () => {
    const admin = await createAdmin();
    const created = await createStation(admin.accessToken);
    const owner = await registerUser({ email: 'o@example.com', role: 'owner', isActive: false });
    const res = await request(app)
      .patch(`/stations/${created.body.data.id}/assign-owner`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ ownerId: owner.user.id });
    expect(res.status).toBe(400);
  });

  it('assign-owner với ownerId không phải role owner -> 400 VALIDATION_ERROR', async () => {
    const admin = await createAdmin();
    const created = await createStation(admin.accessToken);
    const driver = await registerUser();

    const res = await request(app)
      .patch(`/stations/${created.body.data.id}/assign-owner`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ ownerId: driver.user.id });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('owner/driver gọi assign-owner -> 403', async () => {
    const admin = await createAdmin();
    const created = await createStation(admin.accessToken);
    const driver = await registerUser();

    const res = await request(app)
      .patch(`/stations/${created.body.data.id}/assign-owner`)
      .set('Authorization', `Bearer ${driver.accessToken}`)
      .send({ ownerId: driver.user.id });
    expect(res.status).toBe(403);
  });
});

describe('Mức chia cho đối tác (partnerSharePerKwh)', () => {
  const patchStation = (token, id, body) =>
    request(app).patch(`/stations/${id}`).set('Authorization', `Bearer ${token}`).send(body);

  it('tạo trạm không gửi mức chia -> 750; gửi 900 -> 900', async () => {
    const admin = await createAdmin();
    const byDefault = await createStation(admin.accessToken);
    expect(byDefault.status).toBe(201);
    expect(byDefault.body.data.partnerSharePerKwh).toBe(750);
    const custom = await createStation(admin.accessToken, { code: 'ST02', partnerSharePerKwh: 900 });
    expect(custom.status).toBe(201);
    expect(custom.body.data.partnerSharePerKwh).toBe(900);
  });

  it('sửa mức chia: 0 lưu được; gửi tên không làm đổi mức chia', async () => {
    const admin = await createAdmin();
    const { id } = (await createStation(admin.accessToken)).body.data;
    const zero = await patchStation(admin.accessToken, id, { partnerSharePerKwh: 0 });
    expect(zero.status).toBe(200);
    expect(zero.body.data).toMatchObject({ name: 'Trạm Cầu Giấy', partnerSharePerKwh: 0 });
    const renamed = await patchStation(admin.accessToken, id, { name: 'Tên mới' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data).toMatchObject({ name: 'Tên mới', partnerSharePerKwh: 0 });
  });

  it('mức chia âm, lẻ, hoặc trên 3.900 -> 400 VALIDATION_ERROR', async () => {
    const admin = await createAdmin();
    const { id } = (await createStation(admin.accessToken)).body.data;
    for (const partnerSharePerKwh of [-1, 750.5, 3901]) {
      const created = await createStation(admin.accessToken, { code: 'ST02', partnerSharePerKwh });
      const updated = await patchStation(admin.accessToken, id, { partnerSharePerKwh });
      for (const res of [created, updated]) {
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
    }
  });

  it('mức chia chỉ lộ ở /stations/managed, không lộ ở /stations và /stations/:id', async () => {
    const admin = await createAdmin();
    const { id } = (await createStation(admin.accessToken)).body.data;
    const managed = await request(app).get('/stations/managed').set('Authorization', `Bearer ${admin.accessToken}`);
    expect('partnerSharePerKwh' in managed.body.data[0]).toBe(true);
    const list = await request(app).get('/stations');
    expect('partnerSharePerKwh' in list.body.data[0]).toBe(false);
    const detail = await request(app).get(`/stations/${id}`);
    expect('partnerSharePerKwh' in detail.body.data).toBe(false);
  });

  it('đối tác, tài xế sửa mức chia -> 403', async () => {
    const admin = await createAdmin();
    const { id } = (await createStation(admin.accessToken)).body.data;
    const owner = await registerUser({ email: 'o@example.com', role: 'owner' });
    const driver = await registerUser();
    await request(app)
      .patch(`/stations/${id}/assign-owner`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ ownerId: owner.user.id });
    for (const { accessToken } of [owner, driver]) {
      expect((await patchStation(accessToken, id, { partnerSharePerKwh: 3900 })).status).toBe(403);
    }
  });
});

describe('DELETE /stations/:id (chỉ admin, ngừng hoạt động - soft)', () => {
  it('admin ngừng hoạt động được; trạm biến khỏi danh sách public nhưng vẫn còn trong DB; driver -> 403', async () => {
    const admin = await createAdmin();
    const created = await createStation(admin.accessToken);
    const driver = await registerUser();

    const forbidden = await request(app)
      .delete(`/stations/${created.body.data.id}`)
      .set('Authorization', `Bearer ${driver.accessToken}`);
    expect(forbidden.status).toBe(403);

    const res = await request(app)
      .delete(`/stations/${created.body.data.id}`)
      .set('Authorization', `Bearer ${admin.accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.isActive).toBe(false);

    const after = await request(app).get(`/stations/${created.body.data.id}`);
    expect(after.status).toBe(404);
    const list = await request(app).get('/stations');
    expect(list.body.data).toHaveLength(0);
    const managed = await request(app).get('/stations/managed').set('Authorization', `Bearer ${admin.accessToken}`);
    expect(managed.body.data[0].isActive).toBe(false);
  });

  it('còn lượt giữ trụ -> 409 STATION_IN_USE; lượt đã huỷ hoặc quá giờ thì ngừng được', async () => {
    const admin = await createAdmin();
    const created = await createStation(admin.accessToken);
    const driver = await registerUser();
    const portId = created.body.data.ports[0].id;
    await pool.query(
      `INSERT INTO bookings (user_id, port_id, start_time, end_time, status)
       VALUES ($1, $2, now(), now() + interval '30 minutes', 'confirmed')`,
      [driver.user.id, portId],
    );
    const deactivate = (id) =>
      request(app).delete(`/stations/${id}`).set('Authorization', `Bearer ${admin.accessToken}`);
    const res = await deactivate(created.body.data.id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('STATION_IN_USE');

    await pool.query("UPDATE bookings SET status = 'cancelled' WHERE port_id = $1", [portId]);
    expect((await deactivate(created.body.data.id)).status).toBe(200);

    // Lượt quá giờ mà job chưa kịp đổi trạng thái vẫn là confirmed
    const other = await createStation(admin.accessToken, { code: 'ST02' });
    await pool.query(
      `INSERT INTO bookings (user_id, port_id, start_time, end_time, status)
       VALUES ($1, $2, now() - interval '40 minutes', now() - interval '10 minutes', 'confirmed')`,
      [driver.user.id, other.body.data.ports[0].id],
    );
    expect((await deactivate(other.body.data.id)).status).toBe(200);
  });
});

describe('PATCH /ports/:id/service (bảo trì cổng)', () => {
  it('owner được phân công bật bảo trì; owner khác -> 403', async () => {
    const admin = await createAdmin();
    const created = await createStation(admin.accessToken);
    const owner = await registerUser({ email: 'o@example.com', role: 'owner' });
    const otherOwner = await registerUser({ email: 'o2@example.com', role: 'owner' });
    const driver = await registerUser();
    await request(app)
      .patch(`/stations/${created.body.data.id}/assign-owner`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ ownerId: owner.user.id });
    const portId = created.body.data.ports[0].id;
    await pool.query(
      `INSERT INTO bookings (user_id, port_id, start_time, end_time, status)
       VALUES ($1, $2, now(), now() + interval '30 minutes', 'confirmed')`,
      [driver.user.id, portId],
    );

    const forbidden = await request(app)
      .patch(`/ports/${portId}/service`)
      .set('Authorization', `Bearer ${otherOwner.accessToken}`)
      .send({ serviceStatus: 'maintenance' });
    expect(forbidden.status).toBe(403);

    const res = await request(app)
      .patch(`/ports/${portId}/service`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ serviceStatus: 'maintenance', reason: 'Hỏng cáp' });
    expect(res.status).toBe(200);
    expect(res.body.data.port).toMatchObject({ id: portId, serviceStatus: 'maintenance', online: false });
  });
});
