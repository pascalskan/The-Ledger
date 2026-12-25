// Real, everyday currencies, taken from the active ISO 4217 codes ("List One", published by SIX,
// 2026-09-17), per Phase 1 spec §4.1. A company's currency is fixed for good, so:
// - XAF, XOF, XPF, XCD and XCG are included despite the X: they are legal tender where used.
// - Every other X code (metals, test and accounting units) is left out, and so are the funds codes
//   and units of account BOV, CHE, CHW, CLF, COU, MXV, USN, UYI and UYW: nobody trades in them.
// The database checks the format only, so this list can change without a migration.
const CODES =
  "AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD " +
  "CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD " +
  "GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD " +
  "KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO " +
  "NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE " +
  "SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VED VES VND " +
  "VUV WST XAF XCD XCG XOF XPF YER ZAR ZMW ZWG";

export const CURRENCY_CODES: ReadonlySet<string> = new Set(CODES.split(" "));
