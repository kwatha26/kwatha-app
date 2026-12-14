import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateLoanTerms } from './loanCalculations.js'

test('zero-rate offer includes the configured fee and rounds to cents', () => {
  const terms = calculateLoanTerms({
    principal: 12000,
    annualRatePercent: 0,
    fixedFee: 120,
    months: 12,
  })

  assert.deepEqual(terms, {
    principal: 12000,
    financeCharge: 120,
    totalRepayment: 12120,
    months: 12,
    instalmentAmount: 1010,
    annualRatePercent: 0,
    fixedFee: 120,
    calculationMethod: 'fixed_monthly_amortization_v1',
  })
})

test('positive annual rate produces a finance charge above principal', () => {
  const terms = calculateLoanTerms({
    principal: 10000,
    annualRatePercent: 12,
    fixedFee: 0,
    months: 12,
  })

  assert.equal(terms.totalRepayment > terms.principal, true)
  assert.equal(terms.financeCharge, 661.85)
  assert.equal(terms.instalmentAmount, 888.49)
})

test('invalid amount, rate, fee, and period are rejected', () => {
  const valid = { principal: 1000, annualRatePercent: 0, fixedFee: 0, months: 6 }
  assert.throws(() => calculateLoanTerms({ ...valid, principal: 0 }), /greater than zero/)
  assert.throws(() => calculateLoanTerms({ ...valid, annualRatePercent: -1 }), /rate is invalid/)
  assert.throws(() => calculateLoanTerms({ ...valid, fixedFee: -1 }), /fee is invalid/)
  assert.throws(() => calculateLoanTerms({ ...valid, months: 0 }), /repayment period/)
})
