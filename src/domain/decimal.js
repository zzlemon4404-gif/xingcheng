'use strict';

const POW10 = [1n];
function pow10(power) {
  if (!Number.isSafeInteger(power) || power < 0 || power > 1000) throw new RangeError('小数位数超出范围');
  while (POW10.length <= power) POW10.push(POW10[POW10.length - 1] * 10n);
  return POW10[power];
}

/**
 * Parse a decimal string exactly. Monetary values must arrive as strings so
 * their source precision is never reconstructed from a binary float.
 * @param {string} value
 * @returns {{coefficient: bigint, scale: number}}
 */
function parseDecimal(value) {
  if (typeof value !== 'string') throw new TypeError('十进制金额必须以字符串传入');
  const text = value.trim();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new TypeError(`无效的十进制数：${text}`);
  const fraction = match[3] || '';
  const digits = `${match[2]}${fraction}`;
  let coefficient = BigInt(digits);
  if (match[1] === '-') coefficient = -coefficient;
  return { coefficient, scale: fraction.length };
}

function formatDecimal(decimal, minimumScale = 0) {
  let { coefficient, scale } = decimal;
  if (!Number.isSafeInteger(minimumScale) || minimumScale < 0) throw new RangeError('minimumScale 无效');
  while (scale > minimumScale && coefficient !== 0n && coefficient % 10n === 0n) {
    coefficient /= 10n;
    scale -= 1;
  }
  if (scale < minimumScale) {
    coefficient *= pow10(minimumScale - scale);
    scale = minimumScale;
  }
  const negative = coefficient < 0n;
  let digits = (negative ? -coefficient : coefficient).toString();
  if (scale) digits = digits.padStart(scale + 1, '0');
  const integer = scale ? digits.slice(0, -scale) : digits;
  const fraction = scale ? digits.slice(-scale) : '';
  return `${negative ? '-' : ''}${integer}${scale ? `.${fraction}` : ''}`;
}

function decimalToMilli(value) {
  const decimal = typeof value === 'string' ? parseDecimal(value) : value;
  if (decimal.scale > 3) throw new RangeError('账面数量最多保留三位小数');
  const milli = decimal.coefficient * pow10(3 - decimal.scale);
  const result = Number(milli);
  if (!Number.isSafeInteger(result)) throw new RangeError('账面数量超出安全整数范围');
  return result;
}

function milliToDecimal(milli) {
  if (!Number.isSafeInteger(milli)) throw new TypeError('账面数量必须是安全整数千分单位');
  return formatDecimal({ coefficient: BigInt(milli), scale: 3 }, 3);
}

/** Round half away from zero to the requested decimal scale. */
function roundToScale(decimal, targetScale) {
  if (!Number.isSafeInteger(targetScale) || targetScale < 0) throw new RangeError('舍入位数无效');
  if (decimal.scale <= targetScale) {
    return decimal.coefficient * pow10(targetScale - decimal.scale);
  }
  const divisor = pow10(decimal.scale - targetScale);
  const negative = decimal.coefficient < 0n;
  const absolute = negative ? -decimal.coefficient : decimal.coefficient;
  let quotient = absolute / divisor;
  const remainder = absolute % divisor;
  if (remainder * 2n >= divisor) quotient += 1n;
  return negative ? -quotient : quotient;
}

function centsToString(cents) {
  if (typeof cents !== 'bigint') cents = BigInt(cents);
  return formatDecimal({ coefficient: cents, scale: 2 }, 2);
}

function centsToSafeNumber(cents) {
  const result = Number(cents);
  if (!Number.isSafeInteger(result)) throw new RangeError('金额超出安全整数分范围');
  return result;
}

/** Calculate (quantityMilli / 1000) * price, rounded once to cents. */
function quantityPriceCents(quantityMilli, priceDecimal) {
  if (!Number.isSafeInteger(quantityMilli)) throw new TypeError('数量差异必须是安全整数千分单位');
  if (priceDecimal === null || priceDecimal === undefined || priceDecimal === '') return null;
  const price = typeof priceDecimal === 'string' ? parseDecimal(priceDecimal) : priceDecimal;
  const product = { coefficient: BigInt(quantityMilli) * price.coefficient, scale: price.scale + 3 };
  return centsToSafeNumber(roundToScale(product, 2));
}

function sumCents(values) {
  let cents = 0n;
  let pendingCount = 0;
  for (const value of values) {
    if (value === null || value === undefined) pendingCount += 1;
    else {
      if (!Number.isSafeInteger(value)) throw new TypeError('金额分值必须是安全整数');
      cents += BigInt(value);
    }
  }
  const knownSubtotalCents = centsToSafeNumber(cents);
  return {
    knownSubtotalCents,
    pendingCount,
    totalCents: pendingCount === 0 ? knownSubtotalCents : null
  };
}

module.exports = {
  centsToSafeNumber,
  centsToString,
  decimalToMilli,
  formatDecimal,
  milliToDecimal,
  parseDecimal,
  quantityPriceCents,
  roundToScale,
  sumCents
};
