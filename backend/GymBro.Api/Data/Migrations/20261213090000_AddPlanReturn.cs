using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>Additive. The plan's question on coming back after a break: when it was answered, how, and what to undo.</summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261213090000_AddPlanReturn")]
    public partial class AddPlanReturn : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateOnly>(name: "return_on", table: "training_plans", type: "date", nullable: true);
            migrationBuilder.AddColumn<string>(name: "return_choice", table: "training_plans", type: "character varying(16)", maxLength: 16, nullable: true);
            migrationBuilder.AddColumn<string>(name: "return_undo", table: "training_plans", type: "text", nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "return_on", table: "training_plans");
            migrationBuilder.DropColumn(name: "return_choice", table: "training_plans");
            migrationBuilder.DropColumn(name: "return_undo", table: "training_plans");
        }
    }
}
