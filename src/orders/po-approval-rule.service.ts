import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PoApprovalRule } from '../entities/table/po-approval-rule.entity.js';

export interface ApprovalRuleEvaluation {
    requireApproval: boolean;
    matchedRuleId: number | null;
    reason: string;
}

@Injectable()
export class PoApprovalRuleService {
    constructor(
        @InjectRepository(PoApprovalRule, 'dbConnection')
        private readonly ruleRepo: Repository<PoApprovalRule>,
    ) {}

    async evaluate(params: {
        ordType: number;
        vendorType?: number | null;
        amount: number;
    }): Promise<ApprovalRuleEvaluation> {
        const rules = await this.ruleRepo.find({
            where: {
                ORD_TYPE: params.ordType,
                IS_ACTIVE: 1,
            },
            order: {
                PRIORITY: 'ASC',
                RULE_ID: 'ASC',
            },
        });

        for (const rule of rules) {
            if (
                rule.VND_TYPE !== null &&
                rule.VND_TYPE !== undefined &&
                params.vendorType !== null &&
                params.vendorType !== undefined &&
                Number(rule.VND_TYPE) !== Number(params.vendorType)
            ) {
                continue;
            }

            if (
                rule.MIN_AMOUNT !== null &&
                rule.MIN_AMOUNT !== undefined &&
                params.amount < Number(rule.MIN_AMOUNT)
            ) {
                continue;
            }

            if (
                rule.MAX_AMOUNT !== null &&
                rule.MAX_AMOUNT !== undefined &&
                params.amount > Number(rule.MAX_AMOUNT)
            ) {
                continue;
            }

            return {
                requireApproval: Number(rule.REQUIRE_APPROVAL) === 1,
                matchedRuleId: rule.RULE_ID,
                reason:
                    rule.DESCRIPTION ||
                    `Matched rule #${rule.RULE_ID} for ORD_TYPE=${params.ordType}`,
            };
        }

        // Safe default: require approval when no rule explicitly allows auto-release
        return {
            requireApproval: true,
            matchedRuleId: null,
            reason: `No active rule matched ORD_TYPE=${params.ordType}; defaulting to approval required`,
        };
    }

    async findAllActive(): Promise<PoApprovalRule[]> {
        return this.ruleRepo.find({
            where: { IS_ACTIVE: 1 },
            order: { PRIORITY: 'ASC', RULE_ID: 'ASC' },
        });
    }
}
