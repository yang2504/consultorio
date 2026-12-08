import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { ClinicError, date, field, prescriptionData, roles, specialty, time, transitions } from '../domain/clinic.js';

export const clinicalRoles = ['administrador', 'medico'];
export const scheduleRoles = [...clinicalRoles, 'recepcion'];
const kinds = ['Antecedente', 'Consulta', 'Diagnóstico', 'Orden', 'Resultado', 'Informe'];

function passwordHash(password, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}

function existing(value, message = 'No se encontró el registro.') {
  if (!value) throw new ClinicError(message, 404);
  return value;
}

function allow(actor, roles) {
  if (!roles.includes(actor.role)) throw new ClinicError('No tienes permiso para esta acción.', 403);
}

export function createClinic(store) {
  const audit = (actor, action, entity) => store.audit(actor.id, action, entity);
  const change = (actor, action, execute, id) => store.transaction(() => {
    const result = execute();
    audit(actor, action, id ?? result);
    return result;
  });

  function addStaff(input, role) {
    const name = field(input.name, 'Nombre', 120);
    const username = field(input.username, 'Usuario', 60);
    if (!/^[A-Z0-9._-]{3,60}$/.test(username)) throw new ClinicError('Usa entre 3 y 60 letras, números, puntos o guiones en el usuario.');
    const password = input.password;
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      throw new ClinicError('La contraseña debe tener entre 8 y 128 caracteres.');
    }
    if (!roles.includes(role)) throw new ClinicError('Selecciona un perfil válido.');
    return store.addStaff(name, username, role, passwordHash(password));
  }

  const visitFor = patientId => store.hasHistory(patientId) ? 'reconsulta' : 'primera';

  function appointmentData(input, excludedId = 0) {
    const patient = existing(store.patient(Number(input.patientId)), 'Selecciona un paciente registrado.');
    const current = excludedId ? existing(store.appointment(excludedId)) : null;
    const professionalId = current?.professional_id ?? existing(store.professional(), 'Configura la cuenta principal del consultorio.').id;
    const technician = input.technicianId ? existing(store.staffById(Number(input.technicianId)), 'Selecciona un técnico.') : null;
    if (technician && technician.role !== 'tecnico') throw new ClinicError('Selecciona un técnico.');
    const kind = specialty(input.specialty ?? 'consulta');
    const visitType = current?.visit_type ?? visitFor(patient.id);
    const day = date(input.day);
    if (input.start === undefined && input.duration === undefined) {
      return [patient.id, professionalId, kind, day, 0, 1440, technician?.id ?? null, visitType];
    }
    const start = time(input.start);
    const duration = Number(input.duration);
    const end = start + duration;
    if (!Number.isInteger(duration) || duration < 5 || duration > 480 || end > 1440) {
      throw new ClinicError('La cita debe durar entre 5 y 480 minutos y terminar el mismo día.');
    }
    if (store.conflicts(patient.id, professionalId, technician?.id ?? null, kind, day, start, end, excludedId)) {
      throw new ClinicError('El paciente, el personal o la sala de esa especialidad ya tiene una cita en ese horario.', 409);
    }
    return [patient.id, professionalId, kind, day, start, end, technician?.id ?? null, visitType];
  }

  function studyForTechnician(actor, id) {
    const study = existing(store.appointment(id));
    if (actor.role === 'tecnico' && (study.technician_id !== actor.id || ['cancelada', 'pendiente'].includes(study.status))) {
      throw new ClinicError('El estudio debe estar confirmado y asignado a tu usuario.', 403);
    }
    return study;
  }

  return {
    needsSetup: () => store.countStaff() === 0,
    setup: input => store.transaction(() => {
      if (store.countStaff()) throw new ClinicError('La cuenta inicial ya está configurada.', 409);
      const id = addStaff(input, 'administrador');
      store.audit(id, 'administrador_inicial', id);
      return store.staffById(id);
    }),
    login(username, password) {
      if (typeof username !== 'string' || username.length > 60 || typeof password !== 'string' || password.length > 128) {
        throw new ClinicError('Usuario o contraseña incorrectos.', 401);
      }
      const row = store.staffByUsername(username.trim().toLocaleUpperCase('es'));
      const expected = row?.password_hash ?? ('0'.repeat(32) + ':' + '0'.repeat(128));
      const actual = passwordHash(password, expected.split(':')[0]);
      if (!timingSafeEqual(Buffer.from(expected), Buffer.from(actual)) || !row) {
        throw new ClinicError('Usuario o contraseña incorrectos.', 401);
      }
      audit(row, 'inicio_sesion');
      return store.staffById(row.id);
    },
    staff(actor) {
      allow(actor, ['administrador']);
      return store.staff();
    },
    addStaff(actor, input) {
      allow(actor, ['administrador']);
      if (input.role === 'medico') throw new ClinicError('El consultorio utiliza una sola cuenta médica.');
      return change(actor, 'alta_personal', () => addStaff(input, input.role));
    },
    overview(actor) {
      audit(actor, 'consulta_agenda');
      const appointments = store.appointments().filter(a => actor.role !== 'tecnico' ||
        (a.technician_id === actor.id && !['pendiente', 'cancelada'].includes(a.status)));
      return {
        patients: actor.role === 'tecnico' ? [] : store.patients(),
        professionalId: store.professional()?.id,
        technicians: actor.role === 'tecnico' ? [] : store.technicians(),
        appointments
      };
    },
    savePatient(actor, input, id) {
      allow(actor, scheduleRoles);
      const existingPatient = id ? existing(store.patient(id)) : null;
      const recorded = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/La_Paz' });
      const ageProvided = input.age !== undefined;
      const age = ageProvided ? Number(input.age) : null;
      if (ageProvided && (!['string', 'number'].includes(typeof input.age) || !/^\d{1,3}$/.test(String(input.age)) || !Number.isInteger(age) || age < 0 || age > 130)) {
        throw new ClinicError('Ingresa una edad de 0 a 130 años.');
      }
      const birthDate = ageProvided ? existingPatient?.birth_date ?? '' : date(input.birthDate);
      const data = [
        field(input.name, 'Nombre completo', 150), field(input.document, 'Documento', 40),
        birthDate, field(input.phone, 'Teléfono', 50, false), age, ageProvided ? recorded : null
      ];
      if (birthDate > recorded) throw new ClinicError('La fecha de nacimiento no puede ser futura.');
      return change(actor, id ? 'edicion_paciente' : 'alta_paciente', () => {
        if (!id) return store.addPatient(...data, recorded);
        existing(store.patient(id));
        store.updatePatient(id, ...data);
        return id;
      });
    },
    saveAppointment(actor, input, id) {
      allow(actor, scheduleRoles);
      return change(actor, id ? 'reprogramacion_cita' : 'alta_cita', () => {
        if (id) {
          const current = existing(store.appointment(id));
          if (!['pendiente', 'confirmada'].includes(current.status)) throw new ClinicError('Solo se pueden reprogramar citas pendientes o confirmadas.', 409);
          const data = appointmentData(input, id);
          if (data[0] !== current.patient_id || data[2] !== current.specialty) {
            throw new ClinicError('La reprogramación conserva el paciente y la especialidad.');
          }
          store.updateAppointment(id, ...data);
          return id;
        }
        return store.addAppointment(...appointmentData(input));
      });
    },
    setStatus(actor, id, status) {
      allow(actor, scheduleRoles);
      return change(actor, 'cita_' + String(status), () => {
        const row = existing(store.appointment(id));
        if (!transitions[row.status].includes(status)) throw new ClinicError('Ese cambio de estado no está permitido.', 409);
        store.setStatus(id, status);
      }, id);
    },
    history(actor, patientId) {
      allow(actor, clinicalRoles);
      const patient = existing(store.patient(patientId));
      audit(actor, 'consulta_expediente', patientId);
      return { patient, appointments: store.appointments().filter(a => a.patient_id === patientId),
        entries: store.entries(patientId).map(({ appointment_visit_type, ...entry }) => ({
          ...entry, visit_type: entry.visit_type ?? appointment_visit_type,
          prescription: JSON.parse(entry.prescription), attachments: store.attachments(entry.id)
        })) };
    },
    addEntry(actor, input, images = []) {
      allow(actor, [...clinicalRoles, 'tecnico']);
      const imaging = input.imaging === true;
      const kind = input.kind ?? (imaging || actor.role === 'tecnico' ? 'Resultado' : 'Consulta');
      if (!kinds.includes(kind)) throw new ClinicError('Selecciona un tipo de registro válido.');
      const title = field(input.title, imaging ? 'Nombre del estudio' : 'Diagnóstico', 150);
      if (imaging && (kind !== 'Resultado' || !images.length)) {
        throw new ClinicError('Adjunta al menos un archivo para guardar el estudio.');
      }
      if (input.prescription !== undefined) {
        allow(actor, clinicalRoles);
        if (imaging) throw new ClinicError('Registra la receta desde el historial clínico.');
      }
      const prescription = input.prescription === undefined ? null : prescriptionData(input.prescription);
      const body = field(input.body, imaging ? 'Observaciones' : 'Historial médico', 12000, !imaging && !prescription);
      const diagnosis = field(input.diagnosis, 'Diagnóstico', 4000, false);
      return store.transaction(() => {
        let reference = null;
        if (input.historyEntryId !== undefined) {
          allow(actor, clinicalRoles);
          const referenceId = Number(input.historyEntryId);
          if (!imaging || !Number.isSafeInteger(referenceId) || referenceId < 1) throw new ClinicError('Selecciona un historial válido para el estudio.');
          reference = existing(store.entry(referenceId));
          if (reference.kind === 'Resultado' || reference.patient_id !== Number(input.patientId)) {
            throw new ClinicError('Selecciona un historial del mismo paciente.');
          }
          if (input.appointmentId && Number(input.appointmentId) !== reference.appointment_id) {
            throw new ClinicError('La cita no corresponde al historial seleccionado.');
          }
        }
        const appointmentId = reference ? reference.appointment_id : input.appointmentId;
        const study = appointmentId ? studyForTechnician(actor, Number(appointmentId)) : null;
        if (actor.role === 'tecnico' && (!study || kind !== 'Resultado')) {
          throw new ClinicError('El perfil técnico registra resultados vinculados a un estudio.', 403);
        }
        if (images.length && study?.status === 'cancelada' && !reference) {
          throw new ClinicError('La cita está cancelada. Carga el estudio desde el expediente del paciente.');
        }
        const patientId = study?.patient_id ?? Number(input.patientId);
        if (!Number.isSafeInteger(patientId) || patientId < 1) throw new ClinicError('Selecciona un paciente registrado.');
        if (study && input.patientId != null && Number(input.patientId) !== patientId) {
          throw new ClinicError('La cita pertenece a otro paciente.');
        }
        const patient = existing(store.patient(patientId));
        const studySpecialty = images.length && (!study || reference) && input.specialty ? specialty(input.specialty) : null;
        if (studySpecialty === 'consulta') throw new ClinicError('Selecciona un tipo de estudio válido.');
        const studyDay = images.length && (!study || reference) && input.studyDate ? date(input.studyDate)
          : (imaging && !reference ? study?.day ?? null : null);
        const id = store.addEntry(patientId, study?.id ?? null, actor.id, kind, title, body, studySpecialty, studyDay, diagnosis,
          prescription ? JSON.stringify(prescription) : null, kind === 'Consulta' ? visitFor(patientId) : null, reference?.id ?? null);
        for (const image of images) store.addAttachment(id, image.name, image.mime, image.data);
        audit(actor, 'registro_clinico', id);
        return prescription
          ? { id, patient, entry: { ...store.entry(id), author: actor.name, prescription } }
          : { id };
      });
    },
    updateEntry(actor, id, input) {
      allow(actor, clinicalRoles);
      return store.transaction(() => {
        const entry = existing(store.entry(id));
        if (entry.kind === 'Resultado') throw new ClinicError('Este resultado se administra desde los estudios adjuntos.');
        if (input.version !== (entry.updated_at ?? entry.created_at)) {
          throw new ClinicError('Este historial cambió. Vuelve a abrir el registro antes de editar.', 409);
        }
        const prescription = input.prescription === undefined ? JSON.parse(entry.prescription)
          : input.prescription === null ? null : prescriptionData(input.prescription);
        const title = field(input.title, 'Diagnóstico', 150);
        const body = field(input.body, 'Historial médico', 12000, !prescription && Boolean(entry.body));
        store.updateEntry(id, title, body, prescription ? JSON.stringify(prescription) : null);
        audit(actor, 'actualizacion_historial', id);
        return { id, patient: store.patient(entry.patient_id),
          entry: { ...store.entry(id), author: store.staffById(entry.author_id).name, prescription } };
      });
    },
    attachment(actor, id) {
      allow(actor, clinicalRoles);
      const image = existing(store.attachment(id));
      audit(actor, 'consulta_adjunto', id);
      return image;
    },
    auditLog(actor) {
      allow(actor, ['administrador']);
      return store.auditLog();
    },
    backup(actor, path) {
      allow(actor, ['administrador']);
      audit(actor, 'copia_seguridad');
      store.backup(path);
    }
  };
}
