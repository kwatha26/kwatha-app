function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

export function calculateLoanTerms({ principal, annualRatePercent, fixedFee = 0, months }) {
  const amount = Number(principal)
  const annualRate = Number(annualRatePercent)
  const fee = Number(fixedFee)
  const period = Number(months)

  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter a loan amount greater than zero.')
  if (!Number.isFinite(annualRate) || annualRate < 0) throw new Error('The product rate is invalid.')
  if (!Number.isFinite(fee) || fee < 0) throw new Error('The product fee is invalid.')
  if (!Number.isInteger(period) || period < 1) throw new Error('Choose a valid repayment period.')

  const monthlyRate = annualRate / 1200
  const baseInstalment = monthlyRate === 0
    ? amount / period
    : amount * monthlyRate / (1 - ((1 + monthlyRate) ** -period))
  const totalRepayment = roundMoney((baseInstalment * period) + fee)

  return {
    principal: roundMoney(amount),
    financeCharge: roundMoney(totalRepayment - amount),
    totalRepayment,
    months: period,
    instalmentAmount: roundMoney(totalRepayment / period),
    annualRatePercent: annualRate,
    fixedFee: roundMoney(fee),
    calculationMethod: 'fixed_monthly_amortization_v1',
  }
}

export function formatNad(value) {
  return new Intl.NumberFormat('en-NA', {
    style: 'currency',
    currency: 'NAD',
    minimumFractionDigits: 2,
  }).format(Number(value) || 0)
}
