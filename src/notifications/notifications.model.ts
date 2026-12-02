import {
  Column,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { oracleBooleanTransformer } from '../../lib/oracle-transformers';
import { UserEntity } from '../auth/auth.model';

@Entity({ name: 'NOTIFICATION_PREFERENCES' })
export class NotificationPreferenceEntity {
  @PrimaryGeneratedColumn({ name: 'PREF_ID', type: 'number' })
  prefId!: number;

  @Column({ name: 'USER_ID', type: 'number', precision: 10, scale: 0, unique: true })
  userId!: number;

  @Column({ name: 'DAYS_BEFORE', type: 'number', precision: 2, scale: 0, default: 3 })
  daysBefore!: number;

  @Column({
    name: 'IS_ENABLED',
    type: 'char',
    length: 1,
    default: 'Y',
    transformer: oracleBooleanTransformer,
  })
  isEnabled!: boolean;

  @Column({
    name: 'ALERT_ON_PRICE_HIKE',
    type: 'char',
    length: 1,
    default: 'Y',
    transformer: oracleBooleanTransformer,
  })
  alertOnPriceHike!: boolean;

  @Column({
    name: 'ALERT_ON_INACTIVITY',
    type: 'char',
    length: 1,
    default: 'Y',
    transformer: oracleBooleanTransformer,
  })
  alertOnInactivity!: boolean;

  @UpdateDateColumn({ name: 'UPDATED_AT', type: 'timestamp' })
  updatedAt!: Date;

  @OneToOne(() => UserEntity)
  @JoinColumn({ name: 'USER_ID', referencedColumnName: 'userId' })
  user?: UserEntity;
}
