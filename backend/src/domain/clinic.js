export const specialties = {
  consulta: 'Consulta general',
  laboratorio: 'Laboratorio',
  ecografia: 'Ecografía',
  tomografia: 'Tomografía',
  rayosx: 'Rayos X'
};

export const transitions = {
  pendiente: ['confirmada', 'cancelada'],
  confirmada: ['en_atencion', 'cancelada'],
  en_atencion: ['completada'],
  completada: [],
  cancelada: []
};

export const roles = ['administrador', 'medico', 'recepcion', 'tecnico'];

export class ClinicError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function field(value, label, max, required = true) {
  if (!required && (value === undefined || value === '')) return '';
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) {
    throw new ClinicError(`${label}: ingresa un valor válido de hasta ${max} caracteres.`);
  }
  const normalized = value.trim().toLocaleUpperCase('es');
  if (normalized.length > max) throw new ClinicError(`${label}: el valor es demasiado largo.`);
  return normalized;
}

export function prescriptionData(value) {
  if (typeof value === 'string') value = { medications: [], instructions: value };
  if (!value || !Array.isArray(value.medications) || value.medications.length > 12) {
    throw new ClinicError('Escribe las indicaciones de la receta en el campo de texto.');
  }
  function text(input, label, max, required = false) {
    if (input === undefined && !required) return '';
    if (typeof input !== 'string' || input.trim().length > max || (required && !input.trim())) {
      throw new ClinicError(`${label}: ingresa un valor válido de hasta ${max} caracteres.`);
    }
    return input.trim();
  }
  const medications = value.medications.map((medication, index) => {
    const suffix = ` del medicamento ${index + 1}`;
    return {
      name: text(medication?.name, `Nombre${suffix}`, 160, true),
      dose: text(medication?.dose, `Dosis${suffix}`, 120, true),
      frequency: text(medication?.frequency, `Frecuencia${suffix}`, 120, true),
      route: text(medication?.route, `Vía${suffix}`, 120),
      duration: text(medication?.duration, `Duración${suffix}`, 120)
    };
  });
  const instructions = text(value.instructions, 'Indicaciones escritas', 4000);
  if (!medications.length && !instructions) throw new ClinicError('Escribe las indicaciones de la receta.');
  return { medications, instructions };
}

export function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ClinicError('Selecciona una fecha válida.');
  }
  const parsed = new Date(value);
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== value) {
    throw new ClinicError('Selecciona una fecha válida.');
  }
  return value;
}

export function time(value) {
  if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new ClinicError('Selecciona una hora válida.');
  }
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

export function specialty(value) {
  if (!Object.hasOwn(specialties, value)) throw new ClinicError('Selecciona una especialidad válida.');
  return value;
}
