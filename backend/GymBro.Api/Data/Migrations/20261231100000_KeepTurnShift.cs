using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>A plan keeps how far on its turn is from its places, so adding or dropping a workout doesn't skip or repeat one.</summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261231100000_KeepTurnShift")]
    public partial class KeepTurnShift : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "turn_shift",
                table: "training_plans",
                type: "integer",
                nullable: false,
                defaultValue: 0);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "turn_shift", table: "training_plans");
        }
    }
}
