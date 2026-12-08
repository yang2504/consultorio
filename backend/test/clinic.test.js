import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { createClinic } from '../src/application/clinic.js';
import { openStore } from '../src/adapters/sqlite.js';
import { createHttp } from '../src/adapters/http.js';

test('flujo local de pacientes, citas, permisos, expediente y respaldo', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'consultorio-test-'));
  const store = openStore(join(directory, 'test.sqlite'));
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const setupCode = 'demo-test-code';
  server.on('request', createHttp(createClinic(store), { publicPath: directory, setupCode, port }));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    store.close();
    await rm(directory, { recursive: true, force: true });
  });

  async function call(path, status, { method = 'GET', body, cookie, noHeader } = {}) {
    const response = await fetch('http://127.0.0.1:' + port + '/api' + path, {
      method, headers: {
        ...(!noHeader && { 'X-Consultorio': 'local' }), ...(cookie && { Cookie: cookie }),
        ...(body && { 'Content-Type': 'application/json' })
      }, body: body && JSON.stringify(body)
    });
    const data = response.headers.get('content-type')?.includes('application/json')
      ? await response.json() : Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, status, JSON.stringify(data));
    return { data, headers: response.headers, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }

  const password = 'contraseña-ficticia';
  const credentials = { name: 'Administración', username: 'admin', password };
  await call('/overview', 401);
  await call('/setup', 403, { method: 'POST', body: { ...credentials, code: setupCode }, noHeader: true });
  const admin = (await call('/setup', 200, { method: 'POST', body: { ...credentials, code: setupCode } })).cookie;
  await call('/setup', 409, { method: 'POST', body: { ...credentials, code: setupCode } });
  await call('/staff', 400, { method: 'POST', cookie: admin, body: { name: 'Especialista', username: 'medico', role: 'medico', password } });
  const doctorId = store.addStaff('ESPECIALISTA', 'MEDICO', 'medico', store.staffByUsername('ADMIN').password_hash);
  const { data: technician } = await call('/staff', 201, { method: 'POST', cookie: admin, body: { name: 'Técnica', username: 'tecnico', role: 'tecnico', password } });
  await call('/staff', 201, { method: 'POST', cookie: admin, body: { name: 'Recepción', username: 'recepcion', role: 'recepcion', password } });
  const login = async username => (await call('/login', 200, { method: 'POST', body: { username, password } })).cookie;
  const reception = await login('recepcion');
  const tech = await login('tecnico');
  const doctor = await login('medico');

  const profile = { name: 'Paciente Ficticio', document: 'TEST-1', birthDate: '1986-02-03', phone: '0000' };
  const { data: patient } = await call('/patients', 201, { method: 'POST', cookie: reception, body: profile });
  await call('/patients', 409, { method: 'POST', cookie: reception, body: profile });
  await call('/patients/' + patient.id, 200, { method: 'PUT', cookie: reception, body: { ...profile, phone: '0001' } });
  await call('/history/' + patient.id, 403, { cookie: reception });
  const details = { patientId: patient.id, professionalId: technician.id, technicianId: technician.id, day: '2026-11-12', specialty: 'ecografia', start: '09:00', duration: 30 };
  const { data: appointment } = await call('/appointments', 201, { method: 'POST', cookie: reception, body: details });
  const doctorAgenda = (await call('/overview', 200, { cookie: doctor })).data;
  assert.equal(doctorAgenda.professionalId, doctorId);
  assert.equal(doctorAgenda.appointments[0].professional_id, doctorId);
  await call('/appointments', 409, { method: 'POST', cookie: reception, body: { ...details, start: '09:20' } });
  assert.equal((await call('/overview', 200, { cookie: tech })).data.appointments.length, 0);
  const statusPath = '/appointments/' + appointment.id + '/status';
  await call(statusPath, 409, { method: 'PATCH', cookie: reception, body: { status: 'completada' } });
  await call(statusPath, 200, { method: 'PATCH', cookie: reception, body: { status: 'confirmada' } });
  assert.equal((await call('/overview', 200, { cookie: tech })).data.appointments[0].id, appointment.id);

  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2NgYGD4DwABBAEAVGr5JwAAAABJRU5ErkJggg==';
  const entry = { patientId: patient.id, appointmentId: appointment.id, kind: 'Resultado', title: 'Resultado de prueba', body: 'Prueba de integración.', image: { name: 'prueba.png', mime: 'image/png', data: png } };
  await call('/entries', 403, { method: 'POST', cookie: tech, body: { ...entry, kind: 'Informe' } });
  await call('/entries', 201, { method: 'POST', cookie: tech, body: entry });
  const { data: history } = await call('/history/' + patient.id, 200, { cookie: admin });
  assert.equal(history.patient.phone, '0001');
  assert.equal(history.entries[0].title, entry.title.toUpperCase());
  const attachment = '/attachments/' + history.entries[0].attachments[0].id;
  await call(attachment, 403, { cookie: reception });
  assert.deepEqual((await call(attachment, 200, { cookie: admin })).data, Buffer.from(png, 'base64'));
  const files = [entry.image, { ...entry.image, name: 'segunda-vista.png' }];
  const { data: radiography } = await call('/appointments', 201, { method: 'POST', cookie: reception,
    body: { ...details, day: '2026-11-10', specialty: 'rayosx' } });
  const imaging = { appointmentId: radiography.id, kind: 'Resultado', imaging: true, title: 'Radiografía de prueba', images: files };
  await call('/entries', 400, { method: 'POST', cookie: admin, body: { ...imaging, appointmentId: null } });
  await call('/entries', 400, { method: 'POST', cookie: admin, body: { ...imaging, patientId: patient.id + 1 } });
  await call('/entries', 400, { method: 'POST', cookie: admin, body: { ...imaging, images: [] } });
  await call('/entries', 400, { method: 'POST', cookie: admin, body: { ...imaging, images: [files[0], { ...files[1], data: 'bm8gZXMgdW4gcG5n' }] } });
  await call('/entries', 403, { method: 'POST', cookie: tech, body: imaging });
  await call('/entries', 201, { method: 'POST', cookie: admin, body: { ...imaging, specialty: 'ecografia', studyDate: '2026-11-12' } });
  const imagingHistory = (await call('/history/' + patient.id, 200, { cookie: admin })).data.entries;
  assert.deepEqual(imagingHistory.map(item => [item.appointment_id, item.specialty, item.study_day, item.attachments.length]),
    [[radiography.id, 'rayosx', '2026-11-10', 2], [appointment.id, 'ecografia', '2026-11-12', 1]]);

  const { data: walkIn } = await call('/patients', 201, { method: 'POST', cookie: reception,
    body: { name: 'Paciente sin cita', document: 'WALK-IN', age: 40 } });
  const prescription = {
    medications: [{ name: 'Medicamento de prueba', dose: '1 mg', frequency: 'Según indicación', route: '', duration: '' }],
    instructions: 'Indicación escrita de prueba.\nSegunda línea.'
  };
  const visit = { patientId: walkIn.id, kind: 'Consulta', title: 'Primera atención', body: 'Nota clínica reservada.', prescription };
  for (const cookie of [reception, tech]) {
    await call('/entries', 403, { method: 'POST', cookie, body: visit });
  }
  await call('/entries', 400, { method: 'POST', cookie: admin,
    body: { ...visit, prescription: { medications: [{ name: 'Incompleto' }] } } });
  const { data: saved } = await call('/entries', 201, { method: 'POST', cookie: admin, body: visit });
  assert.equal(saved.patient.id, walkIn.id);
  assert.equal(saved.entry.appointment_id, null);
  assert.deepEqual(saved.entry.prescription, prescription);
  const writtenOnly = { medications: [], instructions: 'Receta escrita de prueba.' };
  await call('/entries', 201, { method: 'POST', cookie: doctor, body: { ...visit, body: '', prescription: writtenOnly.instructions } });
  const walkInHistory = (await call('/history/' + walkIn.id, 200, { cookie: admin })).data;
  assert.deepEqual(walkInHistory.appointments, []);
  assert.deepEqual(walkInHistory.entries.map(record => record.prescription), [writtenOnly, prescription]);

  const standalone = { ...imaging, appointmentId: null, patientId: walkIn.id, specialty: 'rayosx', studyDate: '2026-11-11' };
  await call('/entries', 403, { method: 'POST', cookie: tech, body: standalone });
  await call('/entries', 400, { method: 'POST', cookie: doctor, body: { ...standalone, specialty: 'consulta' } });
  await call('/entries', 400, { method: 'POST', cookie: doctor, body: { ...standalone, studyDate: '2026-11-31' } });
  const { data: savedStudy } = await call('/entries', 201, { method: 'POST', cookie: doctor, body: standalone });
  const standaloneHistory = (await call('/history/' + walkIn.id, 200, { cookie: doctor })).data;
  const study = standaloneHistory.entries.find(record => record.id === savedStudy.id);
  assert.deepEqual([study.appointment_id, study.specialty, study.study_day, study.attachments.length],
    [null, 'rayosx', standalone.studyDate, 2]);
  assert.deepEqual((await call('/attachments/' + study.attachments[0].id, 200, { cookie: doctor })).data, Buffer.from(png, 'base64'));

  const editPath = '/entries/' + saved.id;
  const edit = { version: saved.entry.created_at, title: 'Diagnóstico actualizado', body: 'Historial médico actualizado.' };
  await call(editPath, 403, { method: 'PUT', cookie: reception, body: edit });
  const { data: edited } = await call(editPath, 200, { method: 'PUT', cookie: doctor, body: edit });
  assert.equal(edited.entry.created_at, saved.entry.created_at);
  assert.equal(edited.entry.author, saved.entry.author);
  assert.ok(edited.entry.updated_at);
  assert.deepEqual(edited.entry.prescription, prescription);
  await call(editPath, 409, { method: 'PUT', cookie: doctor, body: edit });
  const pdf = Buffer.from('%PDF-1.4\n%%EOF');
  const document = { name: 'resultado.pdf', mime: 'application/pdf', data: pdf.toString('base64') };
  const attachedInput = { ...standalone, historyEntryId: saved.id, images: [files[0], document] };
  await call('/entries', 400, { method: 'POST', cookie: doctor, body: { ...attachedInput, patientId: patient.id } });
  await call('/entries', 400, { method: 'POST', cookie: doctor,
    body: { ...attachedInput, images: [{ ...document, data: png }] } });
  const { data: attached } = await call('/entries', 201, { method: 'POST', cookie: doctor, body: attachedInput });
  const currentHistory = (await call('/history/' + walkIn.id, 200, { cookie: doctor })).data.entries;
  const linkedStudy = currentHistory.find(record => record.id === attached.id);
  assert.equal(linkedStudy.history_entry_id, saved.id);
  assert.equal(linkedStudy.history_title, edited.entry.title);
  assert.equal(linkedStudy.history_created_at, saved.entry.created_at);
  assert.equal(linkedStudy.attachments.length, 2);
  const pdfId = linkedStudy.attachments.find(file => file.mime === 'application/pdf').id;
  const downloadPath = '/attachments/' + pdfId;
  await call(downloadPath, 403, { cookie: reception });
  const download = await call(downloadPath, 200, { cookie: doctor });
  assert.equal(download.headers.get('content-type'), 'application/pdf');
  assert.match(download.headers.get('content-disposition'), /^attachment;.*resultado\.pdf/);
  assert.deepEqual(download.data, pdf);
  const { data: bookedNote } = await call('/entries', 201, { method: 'POST', cookie: doctor,
    body: { ...visit, patientId: patient.id, appointmentId: appointment.id } });
  const { data: bookedStudy } = await call('/entries', 201, { method: 'POST', cookie: doctor,
    body: { ...attachedInput, historyEntryId: bookedNote.id, patientId: patient.id } });
  assert.equal(store.entry(bookedStudy.id).appointment_id, appointment.id);
  assert.equal(store.entry(bookedStudy.id).study_date, standalone.studyDate);
  const { data: undatedStudy } = await call('/entries', 201, { method: 'POST', cookie: doctor,
    body: { ...attachedInput, historyEntryId: bookedNote.id, patientId: patient.id, studyDate: '' } });
  const undated = store.entries(patient.id).find(record => record.id === undatedStudy.id);
  assert.equal(undated.study_day, null);
  assert.equal(undated.appointment_day, details.day);

  const snapshot = (await call('/backup', 200, { method: 'POST', cookie: admin })).data;
  const backupPath = join(directory, 'restored.sqlite');
  await writeFile(backupPath, snapshot);
  const restored = openStore(backupPath);
  try {
    assert.equal(restored.patient(patient.id).phone, '0001');
    assert.equal(restored.attachments(imagingHistory[0].id).length, 2);
    assert.deepEqual(JSON.parse(restored.entry(saved.id).prescription), prescription);
    assert.equal(restored.entry(attached.id).history_entry_id, saved.id);
    assert.deepEqual(Buffer.from(restored.attachment(pdfId).data), pdf);
    assert.equal(restored.auditLog()[0].action, 'copia_seguridad');
  } finally {
    restored.close();
  }
  await call('/logout', 200, { method: 'POST', cookie: admin });
  await call('/overview', 401, { cookie: admin });
});
