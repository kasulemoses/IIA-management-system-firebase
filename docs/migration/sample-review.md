# Member migration sample review

The three records in the accompanying CSV are fictional. Run the profiler on one source export at a time. It reads the file locally and prints counts and one-based data row numbers. It makes no database changes.

```sh
npm run profile:members -- docs/migration/fictional-members.csv global
```

| Finding in the sample | Data rows | Question for the source owner |
| --- | --- | --- |
| Two records share a Global ID and give different statuses | 1, 2 | Are these different reporting periods, duplicate records or an incorrect identifier? Which source and effective date establish the current status? |
| An official Global ID is missing | 3 | Is this an applicant awaiting Global registration, or a member whose ID can be recovered? |
| One status has no agreed mapping | 3 | How should this source value map to the membership lifecycle? |

Totals are three records: one active, one expired (the source says "inactive") and one unmapped. A flagged row requires review. The profiler applies the same rules as the staff import, so its findings match what the import will set aside. It preserves IDs as strings and compares trimmed IDs exactly. The status mapping is listed in the README under "Member register and migration".

For a source-owner review, supply an anonymised CSV with columns `source_record_id`, `global_member_id` and `member_status`, plus any optional columns the import accepts. Preserve duplicate relationships and blanks using consistent pseudonyms. Keep real exports outside the repository. Membership should confirm status meanings, ID ownership, and the responsible person for each unresolved exception before import.
