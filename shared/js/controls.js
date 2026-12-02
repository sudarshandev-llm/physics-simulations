/**
 * controls.js — Accessible, touch-friendly (min 44px) UI control builders.
 *
 * API:
 *   createSliderInput({ id, label, unit, min, max, step, value, precision, onChange })
 *   createToggle({ id, label, checked, colorDot, onChange })
 *   createSelect({ id, label, options, value, onChange })
 */

/**
 * Creates a synchronized range slider + number input pair.
 * Validates/clamps numeric entry on blur/Enter without interrupting typing.
 */
export function createSliderInput({
  id,
  label,
  unit = '',
  min,
  max,
  step = 0.1,
  value,
  precision = 2,
  onChange
}) {
  const wrapper = document.createElement('div');
  wrapper.className = 'slider-pair';

  const head = document.createElement('div');
  head.className = 'slider-pair__head';

  const labelEl = document.createElement('label');
  labelEl.className = 'slider-pair__label';
  labelEl.htmlFor = `${id}-number`;
  labelEl.textContent = label;
  head.appendChild(labelEl);

  const inputsRow = document.createElement('div');
  inputsRow.className = 'slider-pair__inputs';

  const range = document.createElement('input');
  range.type = 'range';
  range.id = `${id}-range`;
  range.className = 'slider-pair__range';
  range.min = String(min);
  range.max = String(max);
  range.step = String(step);
  range.value = String(value);
  range.setAttribute('aria-label', `${label} slider`);

  const numWrap = document.createElement('div');
  numWrap.className = 'slider-pair__number-wrap';

  const number = document.createElement('input');
  number.type = 'number';
  number.id = `${id}-number`;
  number.className = 'slider-pair__number';
  number.min = String(min);
  number.max = String(max);
  number.step = String(step);
  number.value = String(Number(value.toFixed(precision)));
  number.setAttribute('aria-label', `${label} value${unit ? ` in ${unit}` : ''}`);

  const unitSpan = document.createElement('span');
  unitSpan.className = 'slider-pair__unit';
  unitSpan.textContent = unit;

  numWrap.appendChild(number);
  numWrap.appendChild(unitSpan);
  inputsRow.appendChild(range);
  inputsRow.appendChild(numWrap);

  wrapper.appendChild(head);
  wrapper.appendChild(inputsRow);

  let currentValue = value;

  function clamp(val) {
    if (!Number.isFinite(val)) return currentValue;
    return Math.min(max, Math.max(min, val));
  }

  function setValue(next, trigger = false) {
    const clamped = clamp(Number(next));
    currentValue = clamped;
    range.value = String(clamped);
    number.value = String(Number(clamped.toFixed(precision)));
    if (trigger && onChange) {
      onChange(clamped);
    }
  }

  range.addEventListener('input', () => {
    const next = clamp(parseFloat(range.value));
    currentValue = next;
    number.value = String(Number(next.toFixed(precision)));
    if (onChange) onChange(next);
  });

  number.addEventListener('input', () => {
    const raw = parseFloat(number.value);
    if (!Number.isFinite(raw)) return;
    const clamped = clamp(raw);
    currentValue = clamped;
    range.value = String(clamped);
    if (onChange) onChange(clamped);
  });

  number.addEventListener('blur', () => {
    const raw = parseFloat(number.value);
    setValue(Number.isFinite(raw) ? raw : currentValue, false);
  });

  function setDisabled(disabled) {
    range.disabled = Boolean(disabled);
    number.disabled = Boolean(disabled);
  }

  return {
    element: wrapper,
    getValue: () => currentValue,
    setValue,
    setDisabled
  };
}

/**
 * Creates an accessible toggle checkbox with optional color indicator dot.
 */
export function createToggle({ id, label, checked = false, colorDot = '', onChange }) {
  const labelEl = document.createElement('label');
  labelEl.className = 'toggle-item';
  labelEl.htmlFor = id;

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = id;
  input.checked = Boolean(checked);

  labelEl.appendChild(input);

  if (colorDot) {
    const dot = document.createElement('span');
    dot.className = 'color-dot';
    dot.style.backgroundColor = colorDot;
    dot.setAttribute('aria-hidden', 'true');
    labelEl.appendChild(dot);
  }

  const text = document.createElement('span');
  text.textContent = label;
  labelEl.appendChild(text);

  input.addEventListener('change', () => {
    if (onChange) onChange(input.checked);
  });

  return {
    element: labelEl,
    isChecked: () => input.checked,
    setChecked: (val) => {
      input.checked = Boolean(val);
    }
  };
}

/**
 * Creates a styled accessible select dropdown.
 */
export function createSelect({ id, label, options, value, onChange }) {
  const wrap = document.createElement('div');
  wrap.className = 'select-field';

  const labelEl = document.createElement('label');
  labelEl.htmlFor = id;
  labelEl.textContent = label;

  const select = document.createElement('select');
  select.id = id;

  for (const opt of options) {
    const optionEl = document.createElement('option');
    optionEl.value = opt.value;
    optionEl.textContent = opt.label;
    if (opt.value === value) optionEl.selected = true;
    select.appendChild(optionEl);
  }

  select.addEventListener('change', () => {
    if (onChange) onChange(select.value);
  });

  wrap.appendChild(labelEl);
  wrap.appendChild(select);

  return {
    element: wrap,
    getValue: () => select.value,
    setValue: (val) => {
      select.value = val;
    }
  };
}
