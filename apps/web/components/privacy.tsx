import { useLocale, useTranslations } from "next-intl";
import { Fragment } from "react";

import { ROWS } from "../lib/browser-storage";
import { formatDate } from "../lib/format";

/** The day on which somebody last wrote these texts. Change it together with them. */
export const UPDATED = "2027-01-01";

export const PARTS = ["file", "demo", "logs", "login", "outside", "delete"] as const;

/** A number with its unit, and Thai words that a browser would end a line inside of (spec 09, section 3). */
const WHOLE = new RegExp(
  `(${[
    ...["\\(เฉพาะเจ้าของเว็บ\\)", "หรือเพิ่งรัน", "แบบสุ่ม", "แต่ละครั้ง", "แต่ละคำขอ", "แต่ละงาน"], // before their parts
    "\\d+ (?:ชั่วโมง|นาที|วัน|ปี|hours|minutes|days|year)",
    ...["เข้าสู่ระบบ", "เบราว์เซอร์", "ฐานข้อมูล", "ข้อมูลส่วนตัว", "ข้อมูลบัญชี", "เลขบัญชี", "รหัสอ้างอิง", "รหัสผ่าน"],
    ...["รหัสสุ่ม", "รหัสงาน", "สมมติฐาน", "ไฟล์เทรด", "ผลเทรด", "กลุ่มทดลอง", "ทำความสะอาด", "จำลองราคา"],
    ...["ผู้เข้าชม", "ตัวนับ", "เจ้าของเว็บ", "คนทั่วไป", "การตั้งค่า", "เว็บนี้", "เว็บอื่น", "ที่อื่น", "ข้อนี้", "หน้าใหม่"],
    ...["หลังจากนั้น", "เท่านั้น", "ไม่ติดตาม", "ไม่บันทึก", "ไม่ส่งต่อ", "ไม่ผูก", "ไม่เก็บ", "ไม่เกิน", "ไม่ได้อีก", "ไม่ต้อง"],
    ...["ไม่ลง", "ไม่มี", "นำมาตรวจ", "ส่วนที่", "คำขอ", "เดโม", "คุกกี้", "โฆษณา", "ชั่วคราว", "หัวข้อ", "ถัดไป", "นับใหม่"],
  ].join("|")})`,
);

const Words = ({ children }: { children: string }) =>
  children.split(WHOLE).map((part, at) =>
    at % 2 === 1 ? (
      <span key={at} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      <Fragment key={at}>{part}</Fragment>
    ),
  );

/** Only text, so it also opens while the API is down. What it says is in spec 11, section 6. */
export function Privacy() {
  const t = useTranslations("privacy");
  const language = useLocale();
  return (
    <>
      <div className="items-baseline gap-x-4 md:flex md:border-b md:border-line md:pb-3.5">
        <h1 className="text-title-phone font-bold md:text-title">{t("title")}</h1>
        <p className="whitespace-nowrap text-muted">{t("updated", { date: formatDate(UPDATED, language) })}</p>
      </div>
      <div className="split:grid split:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 pt-3 md:pt-5 split:pr-7 split:pb-3">
          <p className="text-status font-bold text-pretty md:text-lg">
            <Words>{t("claim")}</Words>
          </p>
          <div className="mt-4 divide-y divide-line-soft max-md:border-t max-md:border-line-soft md:mt-1">
            {PARTS.map((part) => (
              <section key={part} className="gap-x-6 py-4 md:grid md:grid-cols-[180px_minmax(0,1fr)] xl:grid-cols-[208px_minmax(0,1fr)]">
                <h2 className="font-bold">
                  <Words>{t(`parts.${part}.title`)}</Words>
                </h2>
                <p className="max-w-160 text-pretty max-md:mt-1">
                  <Words>{t(`parts.${part}.text`)}</Words>
                </p>
              </section>
            ))}
          </div>
        </div>
        <div className="min-w-0 pt-6 split:border-l split:border-line split:pt-5 split:pl-7">
          <h2 id="stored" className="font-bold">
            <Words>{t("stored.title")}</Words>
          </h2>
          <table aria-labelledby="stored" className="mt-1 w-full border-line-soft max-md:mt-2 max-md:border-t">
            <thead className="sr-only">
              <tr>
                <th scope="col">{t("stored.what")}</th>
                <th scope="col">{t("stored.how_long")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {ROWS.map((row) => (
                <tr key={row} className="align-baseline">
                  <th scope="row" className="w-1/2 py-2 pr-4 text-left font-normal text-pretty">
                    <Words>{t(`stored.rows.${row}.name`)}</Words>
                  </th>
                  <td className="py-2 text-right text-pretty text-muted">
                    <Words>{t(`stored.rows.${row}.life`)}</Words>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-sm text-muted">
            <Words>{t("stored.end")}</Words>
          </p>
        </div>
      </div>
    </>
  );
}
