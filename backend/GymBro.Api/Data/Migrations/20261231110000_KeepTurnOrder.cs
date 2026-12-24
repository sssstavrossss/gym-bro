using System;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>
    /// A plan keeps the order its workouts take turns in, the ones it dropped too, and a workout whose turn it took, in
    /// place of a shift that only held for the place that was next.
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261231110000_KeepTurnOrder")]
    public partial class KeepTurnOrder : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "turn_shift", table: "training_plans");

            migrationBuilder.AddColumn<Guid[]>(
                name: "turn_order",
                table: "training_plans",
                type: "uuid[]",
                nullable: false,
                defaultValueSql: "'{}'");

            migrationBuilder.AddColumn<Guid>(
                name: "plan_turn_id",
                table: "workout_sessions",
                type: "uuid",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "plan_turn_id", table: "workout_sessions");

            migrationBuilder.DropColumn(name: "turn_order", table: "training_plans");

            migrationBuilder.AddColumn<int>(
                name: "turn_shift",
                table: "training_plans",
                type: "integer",
                nullable: false,
                defaultValue: 0);
        }
    }
}
