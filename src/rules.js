// The ratings and label rules from the "Read first" tab, in one place.

export const RATINGS = { 5: 'Excellent', 4: 'Good', 3: 'Fair', 2: 'Poor', 1: 'Unsafe' };

export const LABELS = {
  normal_wear: { name: 'Normal wear', rule: 'From everyday use or age.' },
  damage: { name: 'Damage', rule: 'Caused by the tenant beyond everyday use.' },
  maintenance: { name: 'Maintenance', rule: 'Something the landlord needs to fix.' },
};
