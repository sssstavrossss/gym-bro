using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>A plan keeps the days a week it had before, and until which place, so changing them keeps its block and week.</summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261231090000_KeepPastDays")]
    public partial class KeepPastDays : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "past_days",
                table: "training_plans",
                type: "jsonb",
                nullable: false,
                defaultValueSql: "'[]'");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "past_days", table: "training_plans");
        }
    }
}
